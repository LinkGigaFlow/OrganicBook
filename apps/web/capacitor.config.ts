import type { CapacitorConfig } from '@capacitor/cli';

/** Apps de Android e iOS: la misma app web (dist) dentro de una vista web nativa. */
const config: CapacitorConfig = {
  appId: 'app.cuaderno.notas',
  appName: 'Cuaderno',
  webDir: 'dist',
  android: {
    // Permite hablar con un servidor de la red local por http (docker-compose en el PC).
    // En producción, usa https y quita esta opción.
    allowMixedContent: true,
  },
  ios: {
    contentInset: 'never',
  },
};

export default config;
