import { useCallback, useState } from 'react';
import type { LedgerEntry, MerchantCustomer } from '@udaan/shared';
import { api } from '../../api/client';

export type MerchantSummary = {
  merchant: { id: string; shopName: string; city: string };
  totals: {
    customerCount: number;
    outstandingPaise: number;
    lateCustomerCount: number;
    pendingDraftCount: number;
  };
};

type CustomerPage = { items: MerchantCustomer[]; nextCursor: string | null };
export type KhataDetail = {
  khata: MerchantCustomer;
  shopName: string;
  entries: Array<LedgerEntry & { allocations: Array<{ udhaarEntryId: string; amountPaise: number }> }>;
};

export function useMerchantData() {
  const [summary, setSummary] = useState<MerchantSummary | null>(null);
  const [customers, setCustomers] = useState<MerchantCustomer[]>([]);
  const [customerCursor, setCustomerCursor] = useState<string | null>(null);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshDashboard = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const [merchantResponse, customerResponse] = await Promise.all([
      api<MerchantSummary>('/v1/merchants/me'),
      api<CustomerPage>('/v1/merchants/me/customers?limit=100'),
    ]);
    if (merchantResponse.ok) setSummary(merchantResponse.data);
    if (customerResponse.ok) {
      setCustomers(customerResponse.data.items);
      setCustomerCursor(customerResponse.data.nextCursor);
    }
    if (!merchantResponse.ok || !customerResponse.ok) {
      setLoadError([
        !merchantResponse.ok ? merchantResponse.error.message : null,
        !customerResponse.ok ? customerResponse.error.message : null,
      ].filter(Boolean).join(' · '));
    }
    setLoading(false);
  }, []);

  const loadMoreCustomers = useCallback(async () => {
    if (!customerCursor || customersLoading) return;
    setCustomersLoading(true);
    const response = await api<CustomerPage>(`/v1/merchants/me/customers?limit=100&cursor=${encodeURIComponent(customerCursor)}`);
    if (response.ok) {
      setCustomers((current) => [...current, ...response.data.items]);
      setCustomerCursor(response.data.nextCursor);
    } else {
      setLoadError(response.error.message);
    }
    setCustomersLoading(false);
  }, [customerCursor, customersLoading]);

  const refreshDetail = useCallback(async (customer: MerchantCustomer): Promise<KhataDetail | null> => {
    const response = await api<KhataDetail>(`/v1/ledger/khata/${customer.id}?limit=50`);
    if (!response.ok) {
      setLoadError(response.error.message);
      return null;
    }
    return response.data;
  }, []);

  return {
    summary,
    customers,
    setCustomers,
    customerCursor,
    customersLoading,
    loading,
    loadError,
    setLoadError,
    refreshDashboard,
    loadMoreCustomers,
    refreshDetail,
  };
}
