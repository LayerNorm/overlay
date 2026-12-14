/* eslint-disable @typescript-eslint/no-require-imports -- Expo loads this config as CommonJS. */
module.exports = ({ config }) => {
  if (process.env.EAS_BUILD === 'true' && !process.env.EXPO_PUBLIC_CONVEX_URL?.trim()) {
    throw new Error('Set EXPO_PUBLIC_CONVEX_URL in the selected EAS environment before building.')
  }
  const services = process.env.GOOGLE_SERVICES_JSON?.trim()
  const androidBuild = process.env.EAS_BUILD_PLATFORM === 'android'
  if (androidBuild && process.env.EAS_BUILD_PROFILE === 'production' && !services) {
    throw new Error('Configure the GOOGLE_SERVICES_JSON file in EAS for Android push before release.')
  }
  if (services && process.env.EAS_BUILD_PLATFORM !== 'ios') {
    // Only the remote builder has access to EAS secret files. Never print
    // parser errors, which can include part of the file or a raw env value.
    if (androidBuild && process.env.EAS_BUILD === 'true') {
      let firebase
      try {
        firebase = JSON.parse(require('node:fs').readFileSync(services, 'utf8'))
      } catch {
        throw new Error('GOOGLE_SERVICES_JSON must be a readable Firebase Android JSON file.')
      }
      if (firebase?.project_info?.project_id !== 'overlay-mobile' ||
          !Array.isArray(firebase.client) || !firebase.client.some(client =>
            client?.client_info?.android_client_info?.package_name === config.android.package)) {
        throw new Error('GOOGLE_SERVICES_JSON does not match the Overlay Firebase project and Android package.')
      }
    }
    config.android = { ...config.android, googleServicesFile: services }
  }
  return config
}
