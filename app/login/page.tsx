import { Suspense } from "react";
import { LoginForm } from "./login-form";

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-6 shadow-sm">
        <div className="mb-6 flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-zinc-900 text-xs font-bold text-white">LM</div>
          <h1 className="text-lg font-semibold">Lead Manager</h1>
        </div>
        <Suspense>
          <LoginForm searchParams={searchParams} />
        </Suspense>
      </div>
    </div>
  );
}
