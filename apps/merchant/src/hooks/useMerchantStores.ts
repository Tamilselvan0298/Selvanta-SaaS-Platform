import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useAuth } from "../contexts/AuthContext";
import { merchantApiClient } from "../services/api";
import { useActiveStore } from "./useActiveStore";

export const MERCHANT_STORES_QUERY_KEY = ["merchant", "stores"] as const;

export function useMerchantStores() {
  const { firebaseUser, profile } = useAuth();
  const { selectedStoreId, setSelectedStoreId } = useActiveStore();

  const query = useQuery({
    queryKey: MERCHANT_STORES_QUERY_KEY,
    queryFn: async () => {
      const response = await merchantApiClient.listStores();
      return response.data;
    },
    enabled: Boolean(firebaseUser && profile),
  });

  const stores = query.data ?? [];

  useEffect(() => {
    if (stores.length === 0) {
      if (selectedStoreId !== null) {
        setSelectedStoreId(null);
      }
      return;
    }

    const stillAuthorized = stores.some((store) => store.id === selectedStoreId);
    if (!stillAuthorized && stores[0]) {
      setSelectedStoreId(stores[0].id);
    }
  }, [stores, selectedStoreId, setSelectedStoreId]);

  const activeStore = stores.find((store) => store.id === selectedStoreId) ?? stores[0] ?? null;

  return {
    ...query,
    stores,
    activeStore,
    selectedStoreId: activeStore?.id ?? null,
    setSelectedStoreId,
  };
}
