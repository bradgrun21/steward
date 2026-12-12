import { APP_NAME } from "@/lib/constants";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-5 py-10">
      <div className="mb-6 flex items-center gap-2">
        <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand text-lg font-bold text-white">S</span>
        <span className="text-xl font-bold tracking-tight">{APP_NAME}</span>
      </div>
      {children}
    </main>
  );
}
