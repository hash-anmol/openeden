"use client";

import { useEffect, type ReactNode } from "react";
import { LIcon } from "./icons";

export function ModalShell({
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = 520,
  id,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  id?: string;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="overlay" id="modal-overlay" onClick={onClose}>
      <div
        className="modal medium"
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ width }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2 className="modal-title">{title}</h2>
            {subtitle ? <div className="modal-sub">{subtitle}</div> : null}
          </div>
          <button className="close-x" type="button" aria-label="Close" onClick={onClose}>
            <LIcon name="x" size={17} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? (
          <div className="modal-foot">
            <div className="mf-right">{footer}</div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
