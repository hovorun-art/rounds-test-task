import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { getCurrentListing, listBanners, listPrices, listSnapshots, PAGE_SIZE } from './timeline-api';

export function useCurrentListing(id: string) {
  return useQuery({ queryKey: ['competitors', id, 'current'], queryFn: () => getCurrentListing(id) });
}

export function useBanners(id: string) {
  return useQuery({ queryKey: ['competitors', id, 'banners'], queryFn: () => listBanners(id) });
}

export function usePrices(id: string) {
  return useQuery({ queryKey: ['competitors', id, 'prices'], queryFn: () => listPrices(id) });
}

export function useSnapshots(id: string, changedOnly: boolean) {
  return useInfiniteQuery({
    queryKey: ['competitors', id, 'snapshots', { changedOnly }],
    queryFn: ({ pageParam }) => listSnapshots(id, { before: pageParam, changed: changedOnly }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.length === PAGE_SIZE ? lastPage.at(-1)?.fetchedAt : undefined),  });
}
