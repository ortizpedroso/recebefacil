import { Check } from "lucide-react";

// <a> e não <Link>: na própria landing, o Link não recarrega nem volta ao topo. Quem clica na logo espera o início do site.
export function Logo({ href = "/" }: { href?: string }) {
  return (
    <a href={href} className="flex min-h-11 items-center gap-2 font-display text-lg font-bold text-slate-900">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white">
        <Check className="h-5 w-5" strokeWidth={3} aria-hidden="true" />
      </span>
      RecebeFácil
    </a>
  );
}
