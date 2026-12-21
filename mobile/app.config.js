// Configuración dinámica de Expo: TLS obligatorio por defecto (usesCleartextTraffic: false en app.json).
// Solo permite tráfico HTTP sin cifrar para desarrollo local cuando AF_ALLOW_CLEARTEXT=1.
const baseConfig = require('./app.json');

module.exports = () => {
  const allowCleartext = process.env.AF_ALLOW_CLEARTEXT === '1';
  const expo = baseConfig.expo;
  const plugins = (expo.plugins || []).map((plugin) => {
    if (Array.isArray(plugin) && plugin[0] === 'expo-build-properties') {
      const opts = plugin[1] || {};
      return [
        plugin[0],
        {
          ...opts,
          android: {
            ...(opts.android || {}),
            usesCleartextTraffic: allowCleartext,
          },
        },
      ];
    }
    return plugin;
  });

  return {
    ...expo,
    plugins,
  };
};
