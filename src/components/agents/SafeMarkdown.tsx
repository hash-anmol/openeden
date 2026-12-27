import type { ReactNode } from "react";
import {
  parseMarkdownBlocks,
  sanitizeMarkdownHref,
  type MarkdownBlock,
} from "@/lib/agents/markdown";

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const pattern =
    /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)]+\)|\*[^*\n]+\*|_[^_\n]+_)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${index}`;
    if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`")) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const label = linkMatch[1];
        const href = sanitizeMarkdownHref(linkMatch[2]);
        if (href) {
          nodes.push(
            <a key={key} href={href} target="_blank" rel="noopener noreferrer">
              {label}
            </a>,
          );
        } else {
          nodes.push(label);
        }
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    }
    lastIndex = match.index + token.length;
    index += 1;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function renderLines(lines: string[], keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  lines.forEach((line, index) => {
    if (index > 0) nodes.push(<br key={`${keyPrefix}-br-${index}`} />);
    nodes.push(...renderInline(line, `${keyPrefix}-${index}`));
  });
  return nodes;
}

function renderBlock(block: MarkdownBlock, index: number): ReactNode {
  const key = `md-block-${index}`;
  switch (block.type) {
    case "heading": {
      const level = Math.min(6, Math.max(1, block.level));
      const content = renderInline(block.text, `${key}-h`);
      if (level === 1) return <h1 key={key}>{content}</h1>;
      if (level === 2) return <h2 key={key}>{content}</h2>;
      if (level === 3) return <h3 key={key}>{content}</h3>;
      if (level === 4) return <h4 key={key}>{content}</h4>;
      if (level === 5) return <h5 key={key}>{content}</h5>;
      return <h6 key={key}>{content}</h6>;
    }
    case "paragraph":
      return <p key={key}>{renderLines(block.lines, `${key}-p`)}</p>;
    case "list":
      return block.ordered ? (
        <ol key={key}>
          {block.items.map((item, itemIndex) => (
            <li key={`${key}-li-${itemIndex}`}>{renderInline(item, `${key}-li-${itemIndex}`)}</li>
          ))}
        </ol>
      ) : (
        <ul key={key}>
          {block.items.map((item, itemIndex) => (
            <li key={`${key}-li-${itemIndex}`}>{renderInline(item, `${key}-li-${itemIndex}`)}</li>
          ))}
        </ul>
      );
    case "quote":
      return <blockquote key={key}>{renderLines(block.lines, `${key}-q`)}</blockquote>;
    case "code":
      return (
        <pre key={key} data-lang={block.lang || undefined}>
          <code>{block.code}</code>
        </pre>
      );
    default:
      return null;
  }
}

export function SafeMarkdown({ content }: { content: string }) {
  const blocks = parseMarkdownBlocks(content);
  return <div className="agent-md">{blocks.map((block, index) => renderBlock(block, index))}</div>;
}
