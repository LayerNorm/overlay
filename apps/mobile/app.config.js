module.exports = ({ config }) => {
  if (process.env.EAS_BUILD === 'true' && !process.env.EXPO_PUBLIC_CONVEX_URL?.trim()) {
    throw new Error('Set EXPO_PUBLIC_CONVEX_URL in the selected EAS environment before building.')
  }
  const services = process.env.GOOGLE_SERVICES_JSON?.trim()
  if (services) config.android = { ...config.android, googleServicesFile: services }
  if (process.env.EAS_BUILD_PLATFORM === 'android' && process.env.EAS_BUILD_PROFILE === 'production' && !services) {
    throw new Error('Configure the GOOGLE_SERVICES_JSON file in EAS for Android push before release.')
  }
  return config
}
