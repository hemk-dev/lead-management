import { Suspense } from "react";
import { Nav } from "@/components/nav";
import { authEnabled } from "@/lib/auth";
import { logout } from "../actions";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="border-b border-zinc-200 bg-white md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-r md:border-b-0">
        <div className="flex items-center justify-between gap-2 px-4 py-4 md:block">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-zinc-900 text-xs font-bold text-white">LM</div>
            <span className="font-semibold">Lead Manager</span>
          </div>
          {authEnabled() && (
            <form action={logout} className="md:hidden">
              <button className="text-sm text-zinc-500 hover:text-zinc-900">Log out</button>
            </form>
          )}
        </div>
        <div className="px-3 pb-3">
          <Suspense>
            <Nav />
          </Suspense>
        </div>
        {authEnabled() && (
          <form action={logout} className="hidden px-3 md:absolute md:bottom-4 md:block md:w-56">
            <button className="w-full rounded-md px-3 py-2 text-left text-sm text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
              Log out
            </button>
          </form>
        )}
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
