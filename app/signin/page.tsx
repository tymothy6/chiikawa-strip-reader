// Sign-in page: Google, GitHub or both, whichever is set up. Only the accounts on the allow lists get through.
import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";

export const dynamic = "force-dynamic";

export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await auth()) redirect("/");
  const { error } = await searchParams;
  return (
    <main className="wrap signin">
      <div className="card">
        <h1>Chiikawa reader</h1>
        <p className="small">This reader is private. Sign in with one of your accounts.</p>
        {error && (
          <p className="err" role="alert">
            {error === "AccessDenied" ? "That account isn't on the list for this reader." : "Sign-in didn't work. Please try again."}
          </p>
        )}
        {process.env.AUTH_GOOGLE_ID && (
          <form
            action={async () => {
              "use server";
              await signIn("google", { redirectTo: "/" });
            }}
          >
            <button className="btn" type="submit">Continue with Google</button>
          </form>
        )}
        {process.env.AUTH_GITHUB_ID && (
          <form
            action={async () => {
              "use server";
              await signIn("github", { redirectTo: "/" });
            }}
          >
            <button className="btn" type="submit">Continue with GitHub</button>
          </form>
        )}
      </div>
    </main>
  );
}
