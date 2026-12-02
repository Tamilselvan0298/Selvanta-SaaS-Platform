import { StatusBadge } from "@selvanta/ui";
import { createProductSchema } from "@selvanta/validation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { useMerchantStores } from "../hooks/useMerchantStores";
import { merchantApiClient } from "../services/api";
import { formatPaiseInr, rupeesToPaiseString } from "../utils/money";
import { toStoreSlug } from "../utils/slug";

interface ProductFormValues {
  name: string;
  slug: string;
  categoryId: string;
  sku: string;
  priceInr: string;
  salePriceInr: string;
  stockQuantity: string;
  imageUrl: string;
  description: string;
  status: "DRAFT" | "ACTIVE";
}

export function ProductsPage() {
  const { activeStore, isLoading: storesLoading } = useMerchantStores();
  const queryClient = useQueryClient();
  const [slugTouched, setSlugTouched] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const canManage =
    activeStore?.role === "OWNER" ||
    activeStore?.role === "ADMIN" ||
    activeStore?.role === "MANAGER";

  const categoriesQuery = useQuery({
    queryKey: ["merchant", "categories", activeStore?.id],
    queryFn: async () =>
      activeStore ? (await merchantApiClient.listCategories(activeStore.id)).data : [],
    enabled: Boolean(activeStore?.id),
  });

  const productsQuery = useQuery({
    queryKey: ["merchant", "products", activeStore?.id],
    queryFn: async () =>
      activeStore ? (await merchantApiClient.listProducts(activeStore.id)).data : [],
    enabled: Boolean(activeStore?.id),
  });

  const { register, handleSubmit, setValue, reset } = useForm<ProductFormValues>({
    defaultValues: {
      name: "",
      slug: "",
      categoryId: "",
      sku: "",
      priceInr: "",
      salePriceInr: "",
      stockQuantity: "10",
      imageUrl: "",
      description: "",
      status: "ACTIVE",
    },
  });

  const createMutation = useMutation({
    mutationFn: async (values: ProductFormValues) => {
      if (!activeStore) throw new Error("No active store selected.");
      const pricePaise = rupeesToPaiseString(values.priceInr);
      if (!pricePaise) {
        throw new Error("Enter a valid INR price (e.g. 1499 or 1499.50).");
      }
      const salePricePaise = values.salePriceInr.trim()
        ? rupeesToPaiseString(values.salePriceInr)
        : null;
      if (values.salePriceInr.trim() && !salePricePaise) {
        throw new Error("Enter a valid INR sale price.");
      }
      const parsed = createProductSchema.safeParse({
        categoryId: values.categoryId || null,
        name: values.name.trim(),
        slug: values.slug.trim().toLowerCase(),
        sku: values.sku.trim() || null,
        description: values.description.trim() || null,
        pricePaise,
        salePricePaise,
        status: values.status,
        stockQuantity: Number.parseInt(values.stockQuantity || "0", 10),
        imageUrl: values.imageUrl.trim() || null,
      });
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? "Invalid product details.");
      }
      return (await merchantApiClient.createProduct(activeStore.id, parsed.data)).data;
    },
    onSuccess: async (product) => {
      setErrorMessage(null);
      setSuccessMessage(`Product "${product.name}" saved to PostgreSQL.`);
      setSlugTouched(false);
      reset();
      if (activeStore) {
        await queryClient.invalidateQueries({ queryKey: ["merchant", "products", activeStore.id] });
      }
    },
    onError: (err) => {
      setSuccessMessage(null);
      setErrorMessage(err instanceof Error ? err.message : "Failed to create product.");
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: async ({
      productId,
      status,
    }: {
      productId: string;
      status: "ACTIVE" | "DRAFT" | "ARCHIVED";
    }) => {
      if (!activeStore) throw new Error("No active store selected.");
      return (await merchantApiClient.updateProduct(activeStore.id, productId, { status })).data;
    },
    onSuccess: async () => {
      if (activeStore) {
        await queryClient.invalidateQueries({ queryKey: ["merchant", "products", activeStore.id] });
      }
    },
  });

  if (storesLoading || productsQuery.isLoading) {
    return (
      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/70 p-8 text-sm text-slate-300">
        Loading products...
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

  const products = productsQuery.data ?? [];
  const categories = categoriesQuery.data ?? [];

  return (
    <section className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <StatusBadge tone="violet">Catalog &amp; Inventory</StatusBadge>
          <h1 className="mt-3 text-2xl font-bold text-white">Products</h1>
          <p className="mt-1 text-sm text-slate-400">
            Add products priced in INR (stored as exact paise integers in PostgreSQL). Active
            products appear immediately on your published storefront.
          </p>
        </div>
        <Link
          to="/categories"
          className="rounded-xl border border-violet-500/30 bg-[#150933] px-4 py-2 text-xs font-semibold text-violet-200 hover:border-violet-400"
        >
          Manage Categories
        </Link>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          {successMessage}
        </div>
      )}

      {canManage && (
        <form
          onSubmit={handleSubmit((values) => createMutation.mutate(values))}
          className="space-y-4 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6"
        >
          <h2 className="text-sm font-semibold text-white">Add New Product</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="prod-name" className="block text-xs font-medium text-slate-300">
                Product name <span className="text-rose-400">*</span>
              </label>
              <input
                id="prod-name"
                type="text"
                required
                placeholder="Kanchipuram Soft Silk Saree"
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
              <label htmlFor="prod-slug" className="block text-xs font-medium text-slate-300">
                URL slug <span className="text-rose-400">*</span>
              </label>
              <input
                id="prod-slug"
                type="text"
                required
                placeholder="kanchipuram-soft-silk-saree"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                {...register("slug", {
                  required: true,
                  onChange: () => setSlugTouched(true),
                })}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <div className="space-y-1.5">
              <label htmlFor="prod-price" className="block text-xs font-medium text-slate-300">
                Price (₹ INR) <span className="text-rose-400">*</span>
              </label>
              <input
                id="prod-price"
                type="text"
                required
                placeholder="2499"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                {...register("priceInr", { required: true })}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prod-sale" className="block text-xs font-medium text-slate-300">
                Sale price (₹ optional)
              </label>
              <input
                id="prod-sale"
                type="text"
                placeholder="1999"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                {...register("salePriceInr")}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prod-stock" className="block text-xs font-medium text-slate-300">
                Stock qty
              </label>
              <input
                id="prod-stock"
                type="number"
                min={0}
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
                {...register("stockQuantity")}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prod-status" className="block text-xs font-medium text-slate-300">
                Status
              </label>
              <select
                id="prod-status"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
                {...register("status")}
              >
                <option value="ACTIVE">ACTIVE (Visible on Storefront)</option>
                <option value="DRAFT">DRAFT (Hidden)</option>
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="prod-category" className="block text-xs font-medium text-slate-300">
                Category
              </label>
              <select
                id="prod-category"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
                {...register("categoryId")}
              >
                <option value="">Uncategorized</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prod-sku" className="block text-xs font-medium text-slate-300">
                SKU <span className="text-slate-500">(optional)</span>
              </label>
              <input
                id="prod-sku"
                type="text"
                placeholder="SLK-001"
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                {...register("sku")}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prod-img" className="block text-xs font-medium text-slate-300">
                Product image URL <span className="text-slate-500">(https://)</span>
              </label>
              <input
                id="prod-img"
                type="url"
                placeholder="https://images.unsplash.com/..."
                className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                {...register("imageUrl")}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="prod-desc" className="block text-xs font-medium text-slate-300">
              Description
            </label>
            <textarea
              id="prod-desc"
              rows={2}
              placeholder="Fabric details, dimensions, wash care, and shipping notes..."
              className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
              {...register("description")}
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-6 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400 disabled:opacity-50"
            >
              {createMutation.isPending ? "Saving product..." : "Add Product"}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/80 p-6">
        <h2 className="mb-4 text-sm font-semibold text-white">Store Catalog ({products.length})</h2>
        {products.length === 0 ? (
          <p className="text-sm text-slate-400">
            No products yet. Add your first product above so shoppers can browse and buy it.
          </p>
        ) : (
          <div className="divide-y divide-violet-500/15">
            {products.map((product) => (
              <div
                key={product.id}
                className="flex flex-wrap items-center justify-between gap-4 py-4"
              >
                <div className="flex items-center gap-4">
                  {product.images[0]?.url ? (
                    <img
                      src={product.images[0].url}
                      alt={product.name}
                      className="h-14 w-14 rounded-xl border border-violet-500/20 object-cover"
                    />
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-violet-500/20 bg-[#0b051d] text-xs text-slate-500">
                      No img
                    </div>
                  )}
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-white">{product.name}</p>
                      <StatusBadge
                        tone={
                          product.status === "ACTIVE"
                            ? "emerald"
                            : product.status === "DRAFT"
                              ? "amber"
                              : "slate"
                        }
                      >
                        {product.status}
                      </StatusBadge>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {product.salePricePaise ? (
                        <>
                          <span className="font-semibold text-emerald-300">
                            {formatPaiseInr(product.salePricePaise)}
                          </span>{" "}
                          <span className="line-through text-slate-500">
                            {formatPaiseInr(product.pricePaise)}
                          </span>
                        </>
                      ) : (
                        <span className="font-semibold text-white">
                          {formatPaiseInr(product.pricePaise)}
                        </span>
                      )}{" "}
                      · Stock: <span className="text-slate-200">{product.totalAvailableStock}</span>
                      {product.categoryName ? ` · ${product.categoryName}` : ""}
                    </p>
                  </div>
                </div>

                {canManage && (
                  <div className="flex items-center gap-2">
                    {product.status !== "ACTIVE" ? (
                      <button
                        type="button"
                        onClick={() =>
                          toggleStatusMutation.mutate({ productId: product.id, status: "ACTIVE" })
                        }
                        className="rounded-lg border border-emerald-400/30 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/10"
                      >
                        Activate
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          toggleStatusMutation.mutate({ productId: product.id, status: "DRAFT" })
                        }
                        className="rounded-lg border border-amber-400/30 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/10"
                      >
                        Set Draft
                      </button>
                    )}
                    {product.status !== "ARCHIVED" && (
                      <button
                        type="button"
                        onClick={() =>
                          toggleStatusMutation.mutate({ productId: product.id, status: "ARCHIVED" })
                        }
                        className="rounded-lg border border-rose-400/30 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/10"
                      >
                        Archive
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
