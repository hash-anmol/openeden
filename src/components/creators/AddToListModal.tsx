"use client";

import Link from "next/link";
import { CreatorIcon } from "./icons";

export interface AddToListOption {
  id: string;
  name: string;
  creatorCount: number;
  postCount: number;
  included: boolean;
}

export function AddToListModal({
  handle,
  lists,
  busyListId,
  onToggle,
  onClose,
}: {
  handle: string;
  lists: AddToListOption[];
  busyListId?: string | null;
  onToggle: (listId: string, next: boolean) => void;
  onClose: () => void;
}) {
  return (
    <div className="overlay" id="modal-overlay" onClick={onClose}>
      <div
        className="modal medium"
        id="creator-lists-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Add to list"
        style={{ width: 520 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2 className="modal-title">Add to list</h2>
            <div className="modal-sub">Pick lists for @{handle}. Click as many as you like.</div>
          </div>
          <button className="close-x" aria-label="Close" onClick={onClose}>
            <CreatorIcon name="x" size={17} />
          </button>
        </div>
        <div className="modal-body">
          {lists.length ? (
            lists.map((list) => (
              <label
                key={list.id}
                className="save-list-row"
                style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}
              >
                <input
                  type="checkbox"
                  checked={list.included}
                  disabled={busyListId === list.id}
                  onChange={(e) => onToggle(list.id, e.target.checked)}
                />
                <span>{list.name}</span>
                <span className="slr-count">
                  {list.creatorCount} creators · {list.postCount} posts
                </span>
              </label>
            ))
          ) : (
            <div className="empty-state" style={{ padding: 22, marginBottom: 12 }}>
              <p style={{ margin: 0 }}>
                No creator lists yet. <Link href="/lists">Create one on the Lists page</Link>.
              </p>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <div className="mf-right">
            <button className="btn primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
