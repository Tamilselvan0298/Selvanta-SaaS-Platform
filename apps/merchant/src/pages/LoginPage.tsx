import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { AuthLayout } from "../layouts/AuthLayout";

interface LoginFormValues {
  email: string;
  password: string;
}

export function LoginPage() {
  const { firebaseConfigured, firebaseUser, login } = useAuth();
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>();

  if (firebaseUser) {
    return <Navigate to="/" replace />;
  }

  const onSubmit = async (values: LoginFormValues) => {
    setSubmitError(null);
    try {
      await login(values);
      navigate("/", { replace: true });
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : "Sign-in failed. Verify your credentials.",
      );
    }
  };

  return (
    <AuthLayout
      title="Sign in to your merchant account"
      subtitle="Manage your stores, catalog, inventory, and orders with SELVANTA."
    >
      {!firebaseConfigured && (
        <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          Firebase Authentication client variables are not configured yet. Add{" "}
          <code className="rounded bg-black/30 px-1 py-0.5">VITE_FIREBASE_*</code> values in{" "}
          <code className="rounded bg-black/30 px-1 py-0.5">apps/merchant/.env.local</code> to
          enable sign-in.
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
          <label htmlFor="login-email" className="block text-xs font-medium text-slate-300">
            Email address
          </label>
          <input
            id="login-email"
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
          <label htmlFor="login-password" className="block text-xs font-medium text-slate-300">
            Password
          </label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            className="w-full rounded-xl border border-violet-500/25 bg-[#0b051d] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
            placeholder="••••••••"
            {...register("password", {
              required: "Password is required",
              minLength: {
                value: 6,
                message: "Password must be at least 6 characters",
              },
            })}
          />
          {errors.password && <p className="text-xs text-rose-300">{errors.password.message}</p>}
        </div>

        <button
          type="submit"
          disabled={isSubmitting || !firebaseConfigured}
          className="w-full rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSubmitting ? "Signing in..." : "Sign in"}
        </button>
      </form>

      <p className="mt-5 text-center text-xs text-slate-400">
        New to SELVANTA?{" "}
        <Link to="/register" className="font-medium text-violet-300 hover:text-violet-200">
          Create a merchant account
        </Link>
      </p>
    </AuthLayout>
  );
}
