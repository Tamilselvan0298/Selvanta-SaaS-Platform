import { PLATFORM_NAME } from "@selvanta/configuration";
import { StatusBadge } from "@selvanta/ui";
import { useState, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useMerchantStores } from "../hooks/useMerchantStores";

interface DashboardLayoutProps {
  children: ReactNode;
}

const ACTIVE_NAV_ITEMS = [
  { to: "/", label: "Overview", end: true },
  { to: "/products", label: "Products", end: false },
  { to: "/categories", label: "Categories", end: false },
  { to: "/orders", label: "Orders", end: false },
  { to: "/payments", label: "Payments", end: false },
  { to: "/design", label: "Store Design", end: false },
  { to: "/settings", label: "Store Settings", end: false },
  { to: "/onboarding", label: "Create Store", end: false },
];

const UPCOMING_NAV_ITEMS = [{ label: "Subscription", sprint: "Sprint 7" }];

export function DashboardLayout({ children }: DashboardLayoutProps) {
  const { profile, firebaseUser, syncError, logout, refreshProfile } = useAuth();
  const { stores, activeStore, selectedStoreId, setSelectedStoreId } = useMerchantStores();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const navigate = useNavigate();

  const displayName = profile?.name || firebaseUser?.displayName || "Merchant";
  const displayEmail = profile?.email || firebaseUser?.email || "";

  const handleStoreChange = (value: string) => {
    if (value === "__create__") {
      navigate("/onboarding");
      return;
    }
    setSelectedStoreId(value);
  };

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="flex min-h-screen bg-[#0b051d] text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-violet-500/15 bg-[#110729] lg:flex">
        <div className="flex h-16 items-center justify-between border-b border-violet-500/15 px-5">
          <Link to="/" className="text-base font-bold tracking-wider text-white">
            {PLATFORM_NAME}
          </Link>
          <StatusBadge tone="violet">Merchant</StatusBadge>
        </div>

        <nav className="flex-1 space-y-6 p-4">
          <div className="space-y-1">
            <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Workspace
            </p>
            {ACTIVE_NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `block rounded-xl px-3 py-2 text-sm font-medium transition ${
                    isActive
                      ? "bg-violet-600/25 text-white ring-1 ring-violet-400/30"
                      : "text-slate-300 hover:bg-white/5 hover:text-white"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </div>

          <div className="space-y-1">
            <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Upcoming Modules
            </p>
            {UPCOMING_NAV_ITEMS.map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between rounded-xl px-3 py-2 text-sm text-slate-500"
              >
                <span>{item.label}</span>
                <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px]">{item.sprint}</span>
              </div>
            ))}
          </div>
        </nav>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 flex w-64 flex-col border-r border-violet-500/20 bg-[#110729] p-4">
            <div className="mb-6 flex items-center justify-between">
              <span className="text-base font-bold tracking-wider text-white">{PLATFORM_NAME}</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="rounded-lg px-2 py-1 text-xs text-slate-300 hover:bg-white/10"
              >
                Close
              </button>
            </div>
            <nav className="space-y-1">
              {ACTIVE_NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMobileNavOpen(false)}
                  className={({ isActive }) =>
                    `block rounded-xl px-3 py-2 text-sm font-medium ${
                      isActive ? "bg-violet-600/25 text-white" : "text-slate-300 hover:bg-white/5"
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-violet-500/15 bg-[#0b051d]/90 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg border border-violet-500/25 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/5 lg:hidden"
            >
              Menu
            </button>

            {/* Store Selector */}
            <div className="flex items-center gap-2">
              <label htmlFor="store-selector" className="sr-only">
                Active store
              </label>
              <select
                id="store-selector"
                value={selectedStoreId ?? ""}
                onChange={(e) => handleStoreChange(e.target.value)}
                className="rounded-xl border border-violet-500/25 bg-[#150933] px-3 py-1.5 text-xs font-medium text-white focus:border-violet-400 focus:outline-none sm:text-sm"
              >
                {stores.length === 0 ? (
                  <option value="">No store selected</option>
                ) : (
                  stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name} ({store.role})
                    </option>
                  ))
                )}
                <option value="__create__">+ Create new store</option>
              </select>

              {activeStore && (
                <StatusBadge tone={activeStore.status === "ACTIVE" ? "emerald" : "amber"}>
                  {activeStore.status}
                </StatusBadge>
              )}
            </div>
          </div>

          {/* User Profile Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setProfileMenuOpen((open) => !open)}
              className="flex items-center gap-2 rounded-xl border border-violet-500/25 bg-[#150933] px-3 py-1.5 text-left text-xs transition hover:border-violet-400/50"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-600 text-xs font-semibold text-white">
                {displayName.slice(0, 1).toUpperCase()}
              </span>
              <span className="hidden max-w-[140px] truncate font-medium text-white sm:inline">
                {displayName}
              </span>
            </button>

            {profileMenuOpen && (
              <div className="absolute right-0 mt-2 w-60 rounded-2xl border border-violet-500/20 bg-[#150933] p-2 shadow-xl shadow-black/50">
                <div className="border-b border-violet-500/15 px-3 py-2">
                  <p className="truncate text-sm font-medium text-white">{displayName}</p>
                  <p className="truncate text-xs text-slate-400">{displayEmail}</p>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="mt-1 w-full rounded-xl px-3 py-2 text-left text-xs font-medium text-rose-300 transition hover:bg-rose-500/10"
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </header>

        {syncError && (
          <div className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 sm:mx-6">
            <span>API profile sync error: {syncError}</span>
            <button
              type="button"
              onClick={() => void refreshProfile()}
              className="rounded-lg border border-rose-300/30 px-2.5 py-1 font-medium hover:bg-rose-500/20"
            >
              Retry sync
            </button>
          </div>
        )}

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
