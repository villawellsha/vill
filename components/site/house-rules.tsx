import { site } from "@/content/site";

export function HouseRules({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? "space-y-5" : "space-y-10"}>
      {site.houseRules.map((group) => (
        <section key={group.title}>
          <h2 className={compact ? "font-semibold" : "display text-2xl md:text-3xl"}>{group.title}</h2>
          <ul className={`list-disc space-y-2 pl-5 marker:text-primary ${compact ? "mt-2 text-sm text-muted-foreground" : "mt-4 text-muted-foreground"}`}>
            {group.items.map((item) => (<li key={item}>{item}</li>))}
          </ul>
        </section>
      ))}
    </div>
  );
}
