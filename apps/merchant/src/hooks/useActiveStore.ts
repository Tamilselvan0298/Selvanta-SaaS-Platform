import { create } from "zustand";

interface ActiveStoreState {
  selectedStoreId: string | null;
  setSelectedStoreId: (storeId: string | null) => void;
}

/**
 * Holds UI selection of the active store ID only.
 * Actual store access and role permissions are always verified server-side from PostgreSQL.
 */
export const useActiveStore = create<ActiveStoreState>((set) => ({
  selectedStoreId: null,
  setSelectedStoreId: (storeId) => set({ selectedStoreId: storeId }),
}));
