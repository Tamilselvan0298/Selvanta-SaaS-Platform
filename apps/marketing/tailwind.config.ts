import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}", "../../packages/ui/src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          950: "#0B051D",
          900: "#150933",
          600: "#7C3AED",
          500: "#8B5CF6",
          400: "#A78BFA",
        },
      },
    },
  },
  plugins: [],
};

export default config;
