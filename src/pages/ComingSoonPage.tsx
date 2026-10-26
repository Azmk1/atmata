import { Hourglass } from "lucide-react";

export function ComingSoonPage({ name }: { name: string }) {
  return (
    <section className="system-panel mx-auto mt-16 max-w-lg p-8 text-center">
      <Hourglass className="mx-auto text-arcane" size={32} aria-hidden="true" />
      <h2 className="mt-4 text-xl font-semibold">{name}</h2>
      <p className="mt-2 text-sm text-muted">
        Coming in a future phase. Nothing here is functional yet.
      </p>
    </section>
  );
}
