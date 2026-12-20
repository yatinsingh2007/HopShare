// On EAS, google-services.json comes from the GOOGLE_SERVICES_JSON file variable (git never has it);
// locally it's the file in this folder. The Google Maps key comes from GOOGLE_MAPS_ANDROID_KEY the same way.
module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? config.android.googleServicesFile,
    config: { ...config.android.config, googleMaps: { apiKey: process.env.GOOGLE_MAPS_ANDROID_KEY } },
  },
});
