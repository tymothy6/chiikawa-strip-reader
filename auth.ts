// Google and GitHub sign-in, limited to the accounts listed in ALLOWED_EMAILS and ALLOWED_GITHUB_USERS.
// Sessions are signed cookies (no database). With either list unset, nobody gets in through that provider.
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import GitHub from "next-auth/providers/github";

function list(name: string): string[] {
  return (process.env[name] ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Google, GitHub],
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
  pages: { signIn: "/signin", error: "/signin" },
  callbacks: {
    signIn({ account, profile }) {
      if (account?.provider === "google") {
        const email = String(profile?.email ?? "").toLowerCase();
        return profile?.email_verified === true && list("ALLOWED_EMAILS").includes(email);
      }
      if (account?.provider === "github") {
        const login = String((profile as { login?: string } | undefined)?.login ?? "").toLowerCase();
        return login !== "" && list("ALLOWED_GITHUB_USERS").includes(login);
      }
      return false;
    },
  },
});
