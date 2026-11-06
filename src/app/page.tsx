export const metadata = {
  title: "SonarDocs — Papers, made by chatting",
};

/**
 * Sandbox preview mirror — the live SonarDocs chat app (Vercel production)
 * is embedded full-viewport so the Preview Panel shows the real product.
 * The app itself lives in the SonarDocs repo and deploys to
 * https://sonar-docs.vercel.app (CORS allows localhost:3000 origins).
 */
export default function Home() {
  return (
    <iframe
      id="sd-app"
      src="https://sonar-docs.vercel.app"
      title="SonarDocs — Papers, made by chatting"
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100vh",
        border: "none",
        background: "#fff",
      }}
      allow="camera; microphone; clipboard-write"
    />
  );
}
