export default class AppConfig {
  static readonly simulatorApiUrl =
    process.env.SIMULATOR_API_URL ||
    process.env.NEXT_PUBLIC_SIMULATOR_API_URL ||
    "http://localhost:8000";
}
