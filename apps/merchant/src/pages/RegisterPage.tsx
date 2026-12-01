import { indianPhoneSchema } from "@selvanta/validation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { AuthLayout } from "../layouts/AuthLayout";

interface RegisterFormValues {
  name: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
}

export function RegisterPage() {
  const { firebaseConfigured, firebaseUser, register: registerAccount } = useAuth();
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    watch,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>();

  if (firebaseUser) {
    return <Navigate to="/onboarding" replace />;
  }

  const onSubmit = async (values: RegisterFormValues) => {
    setSubmitError(null);
    try {
      await registerAccount({
        name: values.name,
        email: values.email,
        phone: values.phone.trim() || undefined,
        password: values.password,
      });
      navigate("/onboarding", { replace: true });
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : "Registration failed. Please try again.",
      );
    }
  };

  const passwordValue = watch("password");

  return (
    <AuthLayout
      title="Create your SELVANTA account"
      subtitle="Register as a merchant and launch your store in minutes."
    >
      {!firebaseConfigured && (
        <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          Firebase Authentication client variables are not configured yet. Add{" "}
          <code className="rounded bg-black/30 px-1 py-0.5">VITE_FIREBASE_*</code> values in{" "}
          <code className="rounded bg-black/30 px-1 py-0.5">apps/merchant/.env.local</code> to
          enable registration.
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          {submitError}
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <label htmlFor="reg-name" className="block text-xs font-medium text-slate-300">
            Full name
          </label>
          <input
            id="reg-name"
            type="text"
            autoComplete="name"
            className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
            placeholder="Karthik Subramanian"
            {...register("name", {
              required: "Full name is required",
              minLength: { value: 2, message: "Name must be at least 2 characters" },
            })}
          />
          {errors.name && <p className="text-xs text-rose-300">{errors.name.message}</p>}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="reg-email" className="block text-xs font-medium text-slate-300">
            Email address
          </label>
          <input
            id="reg-email"
            type="email"
            autoComplete="email"
            className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
            placeholder="owner@yourstore.in"
            {...register("email", {
              required: "Email is required",
              pattern: {
                value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
                message: "Enter a valid email address",
              },
            })}
          />
          {errors.email && <p className="text-xs text-rose-300">{errors.email.message}</p>}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="reg-phone" className="block text-xs font-medium text-slate-300">
            Mobile number <span className="text-slate-500">(optional, India)</span>
          </label>
          <input
            id="reg-phone"
            type="tel"
            autoComplete="tel"
            className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
            placeholder="+919876543210"
            {...register("phone", {
              validate: (value) => {
                if (!value.trim()) return true;
                return (
                  indianPhoneSchema.safeParse(value.trim()).success ||
                  "Enter a valid Indian mobile number (e.g. +919876543210)"
                );
              },
            })}
          />
          {errors.phone && <p className="text-xs text-rose-300">{errors.phone.message}</p>}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="reg-password" className="block text-xs font-medium text-slate-300">
            Password
          </label>
          <input
            id="reg-password"
            type="password"
            autoComplete="new-password"
            className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
            placeholder="Minimum 8 characters"
            {...register("password", {
              required: "Password is required",
              minLength: { value: 8, message: "Password must be at least 8 characters" },
            })}
          />
          {errors.password && <p className="text-xs text-rose-300">{errors.password.message}</p>}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="reg-confirm" className="block text-xs font-medium text-slate-300">
            Confirm password
          </label>
          <input
            id="reg-confirm"
            type="password"
            autoComplete="new-password"
            className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
            placeholder="Re-enter password"
            {...register("confirmPassword", {
              required: "Please confirm your password",
              validate: (value) => value === passwordValue || "Passwords do not match",
            })}
          />
          {errors.confirmPassword && (
            <p className="text-xs text-rose-300">{errors.confirmPassword.message}</p>
          )}
        </div>

        <button
          type="submit"
          disabled={isSubmitting || !firebaseConfigured}
          className="w-full rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSubmitting ? "Creating account..." : "Create merchant account"}
        </button>
      </form>

      <p className="mt-5 text-center text-xs text-slate-400">
        Already have an account?{" "}
        <Link to="/login" className="font-medium text-violet-300 hover:text-violet-200">
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
