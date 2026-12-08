import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.kapchagi.app",
  appName: "Kapchagi",
  webDir: "mobile/dist",
  ios: {
    path: "mobile/ios",
    backgroundColor: "#f3eddd",
    contentInset: "never",
    preferredContentMode: "mobile",
  },
  // All UI ships inside the app. Remote pages never receive the native bridge.
  server: { hostname: "localhost", iosScheme: "capacitor" },
};
export default config;
