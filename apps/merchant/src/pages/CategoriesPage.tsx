import { StatusBadge } from "@selvanta/ui";
import { createCategorySchema } from "@selvanta/validation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { useMerchantStores } from "../hooks/useMerchantStores";
import { merchantApiClient } from "../services/api";
import { toStoreSlug } from "../utils/slug";

interface CategoryFormValues {
  name: string;
  slug: string;
  description: string;
}

export function CategoriesPage() {
  const { activeStore, isLoading: storesLoading } = useMerchantStores();
  const queryClient = useQueryClient();
  const [slugTouched, setSlugTouched] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const canManage =
    activeStore?.role === "OWNER" ||
    activeStore?.role === "ADMIN" ||
    activeStore?.role === "MANAGER";

  const categoriesQuery = useQuery({
    queryKey: ["merchant", "categories", activeStore?.id],
    queryFn: async () => {
      if (!activeStore) return [];
      return (await merchantApiClient.listCategories(activeStore.id)).data;
    },
    enabled: Boolean(activeStore?.id),
  });

  const { register, handleSubmit, setValue, reset } = useForm<CategoryFormValues>({
    defaultValues: { name: "", slug: "", description: "" },
  });

  const createMutation = useMutation({
    mutationFn: async (values: CategoryFormValues) => {
      if (!activeStore) throw new Error("No active store selected.");
      const parsed = createCategorySchema.safeParse({
        name: values.name.trim(),
        slug: values.slug.trim().toLowerCase(),
        description: values.description.trim() || null,
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid category.");
      }
      return (await merchantApiClient.createCategory(activeStore.id, parsed.data)).data;
    },
    onSuccess: async () => {
      setErrorMessage(null);
      setSlugTouched(false);
      reset();
      if (activeStore) {
        await queryClient.invalidateQueries({
          queryKey: ["merchant", "categories", activeStore.id],
        });
      }
    },
    onError: (err) => {
      setErrorMessage(err instanceof Error ? err.message : "Failed to create category.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (categoryId: string) => {
      if (!activeStore) throw new Error("No active store selected.");
      await merchantApiClient.deleteCategory(activeStore.id, categoryId);
    },
    onSuccess: async () => {
      if (activeStore) {
        await queryClient.invalidateQueries({
          queryKey: ["merchant", "categories", activeStore.id],
        });
      }
    },
    onError: (err) => {
      setErrorMessage(err instanceof Error ? err.message : "Failed to delete category.");
    },
  });

  if (storesLoading || categoriesQuery.isLoading) {
    return (
      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/70 p-8 text-sm text-slate-300">
        Loading categories...
      </div>
    );
  }

  if (!activeStore) {
    return (
      <section className="mx-auto max-w-2xl rounded-2xl border border-violet-500/25 bg-[#150933]/90 p-8 text-center">
        <h1 className="text-xl font-bold text-white">No store selected</h1>
        <Link
          to="/onboarding"
          className="mt-5 inline-flex rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2.5 text-sm font-semibold text-white"
        >
          Create Store
        </Link>
      </section>
    );
  }

  const categories = categoriesQuery.data ?? [];

  return (
    <section className="mx-auto max-w-4xl space-y-6">
      <div>
        <StatusBadge tone="violet">Catalog Categories</StatusBadge>
        <h1 className="mt-3 text-2xl font-bold text-white">Categories</h1>
        <p className="mt-1 text-sm text-slate-400">
          Organize your products into storefront collections for {activeStore.name}.
        </p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      {canManage && (
        <form
          onSubmit={handleSubmit((values) => createMutation.mutate(values))}
          className="space-y-4 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6"
        >
          <h2 className="text-sm font-semibold text-white">Add Category</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="cat-name" className="block text-xs font-medium text-slate-300">
                Category name
              </label>
              <input
                id="cat-name"
                type="text"
                required
                placeholder="Silk Sarees"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                {...register("name", {
                  required: true,
                  onChange: (event) => {
                    if (!slugTouched) {
                      setValue("slug", toStoreSlug(String(event.target.value)));
                    }
                  },
                })}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cat-slug" className="block text-xs font-medium text-slate-300">
                Slug
              </label>
              <input
                id="cat-slug"
                type="text"
                required
                placeholder="silk-sarees"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                {...register("slug", {
                  required: true,
                  onChange: () => setSlugTouched(true),
                })}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="cat-desc" className="block text-xs font-medium text-slate-300">
              Description <span className="text-slate-500">(optional)</span>
            </label>
            <input
              id="cat-desc"
              type="text"
              placeholder="Handwoven pure mulberry silk sarees from Kanchipuram"
              className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
              {...register("description")}
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2 text-xs font-semibold text-white transition hover:from-violet-500 hover:to-purple-400 disabled:opacity-50"
            >
              {createMutation.isPending ? "Adding..." : "Add Category"}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/80 p-6">
        <h2 className="mb-4 text-sm font-semibold text-white">
          Store Categories ({categories.length})
        </h2>
        {categories.length === 0 ? (
          <p className="text-sm text-slate-400">
            No categories yet. Add your first category above.
          </p>
        ) : (
          <div className="divide-y divide-violet-500/15">
            {categories.map((cat) => (
              <div key={cat.id} className="flex items-center justify-between gap-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-white">{cat.name}</p>
                  <p className="text-xs text-slate-400">
                    <span className="font-mono text-violet-300">/{cat.slug}</span> ·{" "}
                    {cat.productCount ?? 0} products
                  </p>
                </div>
                {canManage && (
                  <button
                    type="button"
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate(cat.id)}
                    className="rounded-lg border border-rose-400/30 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/10"
                  >
                    Delete
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
