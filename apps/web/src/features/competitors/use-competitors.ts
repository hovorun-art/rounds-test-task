import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addCompetitor, listCompetitors, removeCompetitor } from './competitors-api';

const COMPETITORS_KEY = ['competitors'];

export function useCompetitors() {
  return useQuery({ queryKey: COMPETITORS_KEY, queryFn: listCompetitors });
}

export function useAddCompetitor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: addCompetitor,
    onSettled: () => queryClient.invalidateQueries({ queryKey: COMPETITORS_KEY }),
  });
}

export function useRemoveCompetitor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: removeCompetitor,
    onSettled: () => queryClient.invalidateQueries({ queryKey: COMPETITORS_KEY }),
  });
}
