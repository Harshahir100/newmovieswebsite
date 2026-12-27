import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.DEV
    ? "/api"
    : `${(import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "")}/api`,
  timeout: 30000,
});

export default api;