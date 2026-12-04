import { useQuery } from '@tanstack/react-query';
import { api } from './api';

/** One managed project status (Infra → Project statuses). Projects store `key`. */
export interface ProjectStatusOption { key: string; name: string; color: string; monitor: boolean; isDefault: boolean }

/** The project statuses in dropdown order (anyone who can read Projects may read this list). */
export function useProjectStatuses() {
  return useQuery({
    queryKey: ['/infra/project-statuses/options'],
    queryFn: async () => (await api.get('/infra/project-statuses/options')).data as ProjectStatusOption[],
    staleTime: 60_000,
  });
}

/** badge class for a status colour */
export const statusBadge = (color?: string) =>
  `badge badge-${['green', 'amber', 'red', 'blue', 'gray', 'violet'].includes(String(color)) ? color : 'gray'}`;
