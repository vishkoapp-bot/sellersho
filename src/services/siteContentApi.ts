import { apiRequest } from './apiClient';
import { sharedPublicRead } from './sharedPublicRead';

export const siteContentApi = {
  getContent: sharedPublicRead(async () => {
    const data = await apiRequest<{ content?: Record<string, unknown> }>('/site-content');
    return data?.content ?? {};
  }),
};
