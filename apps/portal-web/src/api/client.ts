import axios, { AxiosError } from 'axios';

export const TOKEN_KEY = 'devportal.token';

export const http = axios.create({ baseURL: '/api/v1', timeout: 60000 });

http.interceptors.request.use((cfg) => {
  const t = sessionStorage.getItem(TOKEN_KEY);
  if (t) cfg.headers.Authorization = `Bearer ${t}`;
  return cfg;
});

http.interceptors.response.use(
  (r) => r,
  (e: AxiosError) => {
    if (e.response?.status === 401 && !location.pathname.startsWith('/login')) {
      sessionStorage.removeItem(TOKEN_KEY);
      location.href = '/login';
    }
    return Promise.reject(e);
  },
);

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: any;
}

export const errorBody = (e: unknown): ApiErrorBody =>
  ((e as AxiosError<ApiErrorBody>)?.response?.data as ApiErrorBody) ?? { code: 'NETWORK', message: (e as Error)?.message ?? 'Request failed' };

export const errorMessage = (e: unknown) => errorBody(e).message;
