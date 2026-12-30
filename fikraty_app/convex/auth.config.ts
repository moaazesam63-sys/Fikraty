import { AuthConfig } from "convex/server";

const projectId = "fikraty-a870b";

export default {
  providers: [
    {
      type: "customJwt",
      issuer: `https://securetoken.google.com/${projectId}`,
      applicationID: projectId,
      jwks: "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
      algorithm: "RS256",
    },
  ],
} satisfies AuthConfig;
