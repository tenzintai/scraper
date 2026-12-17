"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "News" },
  { href: "/keywords", label: "Keywords" },
  { href: "/sources", label: "Sources" },
  { href: "/prices", label: "Price tracker" },
];

export default function Nav() {
  const path = usePathname();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="brand">News Monitor</Link>
        <nav>
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className={path === l.href ? "active" : ""}>{l.label}</Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
