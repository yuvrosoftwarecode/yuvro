import React from "react";

export const Section = ({
  title,
  note,
  children,
}: {
  title: string;
  note?: React.ReactNode;
  children: React.ReactNode;
}) => (
  <section>
    <div className="mb-6 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
      <h2 className="text-[22px] font-semibold tracking-tight text-foreground">{title}</h2>
      {note && <span className="text-sm text-muted-foreground">{note}</span>}
    </div>
    {children}
  </section>
);
