import type { ReactNode } from "react";
import { SettingsIcon } from "./icons";

export function CardHead({
  icon,
  title,
  aside,
}: {
  icon: string;
  title: string;
  aside?: ReactNode;
}) {
  return (
    <div className="sc-head">
      <span className="sc-icon">
        <SettingsIcon name={icon} size={16} />
      </span>
      <h2 className="sc-title">{title}</h2>
      {aside ? <div className="settings-card-aside">{aside}</div> : null}
    </div>
  );
}
