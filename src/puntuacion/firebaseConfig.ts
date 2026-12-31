/**
 * Configuración de Firebase Realtime Database para salas multidispositivo en tiempo real.
 *
 * Para activar el modo multidispositivo online:
 * 1. Crea un proyecto gratuito en https://console.firebase.google.com/
 * 2. Activa Realtime Database (región europe-west1 recomendada)
 * 3. Pega tu URL de base de datos aquí (o en la variable de entorno VITE_FIREBASE_DATABASE_URL),
 *    por ejemplo: "https://tu-proyecto-default-rtdb.europe-west1.firebasedatabase.app"
 *
 * Si se deja vacío, la aplicación funcionará automáticamente en modo local (1 solo dispositivo)
 * sin requerir conexión ni configuración adicional.
 */
const DEFAULT_FIREBASE_DATABASE_URL =
  'https://perfect-life-82bb7-default-rtdb.europe-west1.firebasedatabase.app';

export const FIREBASE_DATABASE_URL: string = (
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_FIREBASE_DATABASE_URL ?? DEFAULT_FIREBASE_DATABASE_URL)
)
  .trim()
  .replace(/\/+$/, '');

export function isOnlineRoomsConfigured(): boolean {
  return FIREBASE_DATABASE_URL.startsWith('https://');
}
