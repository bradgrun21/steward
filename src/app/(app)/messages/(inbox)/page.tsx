export const metadata = { title: "Messages" };

/** Nothing open yet: on a phone the list fills the screen, on a computer this sits beside it. */
export default function MessagesPage() {
  return (
    <div className="hidden items-center justify-center bg-slate-50 p-8 text-center text-sm text-slate-500 lg:flex">
      Pick a conversation on the left to read it and reply.
    </div>
  );
}
