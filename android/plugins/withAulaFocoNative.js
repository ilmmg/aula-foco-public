const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Expo Config Plugin para Aula Foco.
 * Inyecta los permisos y el AccessibilityService en el AndroidManifest.xml.
 */
module.exports = function withAulaFocoNative(config) {
  return withAndroidManifest(config, (config) => {
    const mainApplication = config.modResults.manifest.application[0];

    // Asegurar permisos en el manifest
    const permissions = [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.RECEIVE_BOOT_COMPLETED',
      'android.permission.INTERNET',
    ];

    if (!config.modResults.manifest['uses-permission']) {
      config.modResults.manifest['uses-permission'] = [];
    }

    permissions.forEach((perm) => {
      const exists = config.modResults.manifest['uses-permission'].some(
        (p) => p.$['android:name'] === perm
      );
      if (!exists) {
        config.modResults.manifest['uses-permission'].push({
          $: { 'android:name': perm },
        });
      }
    });

    // Registrar AccessibilityService
    if (!mainApplication.service) {
      mainApplication.service = [];
    }

    const serviceName = 'com.aulafoco.accessibility.AulaFocoAccessibilityService';
    const serviceExists = mainApplication.service.some(
      (s) => s.$['android:name'] === serviceName
    );

    if (!serviceExists) {
      mainApplication.service.push({
        $: {
          'android:name': serviceName,
          'android:permission': 'android.permission.BIND_ACCESSIBILITY_SERVICE',
          'android:exported': 'true',
        },
        'intent-filter': [
          {
            action: [
              {
                $: {
                  'android:name': 'android.accessibilityservice.AccessibilityService',
                },
              },
            ],
          },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.accessibilityservice',
              'android:resource': '@xml/accessibility_service_config',
            },
          },
        ],
      });
    }

    return config;
  });
};
