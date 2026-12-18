import * as SecureStore from 'expo-secure-store';
const BASE = process.env.EXPO_PUBLIC_API_URL;
export const getToken = () => SecureStore.getItemAsync('tok');
export const setToken = (t: string | null) => t ? SecureStore.setItemAsync('tok', t) : SecureStore.deleteItemAsync('tok');
export async function api(path: string, method = 'GET', body?: any) {
  const tok = await getToken();
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
}
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
