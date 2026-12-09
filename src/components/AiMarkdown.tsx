import { isValidElement, memo, useEffect, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { isAllowedExternalUrl, openAllowedExternalUrl } from '../services/aiBridge';
import { writeClipboard } from '../services/nativeBridge';

interface AiMarkdownProps {
  content: string;
}

const REMARK_PLUGINS = [remarkGfm];

export function normalizeMarkdownBullets(content: string): string {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let fenceChar: string | null = null;
  let fenceLen = 0;
  let inIndentedCode = false;
  let prevWasBlankOrStart = true;
  let prevWasList = false;

  return lines
    .map((line) => {
      if (fenceChar) {
        const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
        if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
          fenceChar = null;
          fenceLen = 0;
        }
        prevWasBlankOrStart = false;
        prevWasList = false;
        return line;
      }

      if (!line.trim()) {
        prevWasBlankOrStart = true;
        return line;
      }

      const isIndented4 = /^(?: {4}|\t)/.test(line);
      if ((inIndentedCode || (prevWasBlankOrStart && !prevWasList)) && isIndented4) {
        inIndentedCode = true;
        prevWasBlankOrStart = false;
        return line;
      }
      inIndentedCode = false;

      const openMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (openMatch) {
        const marker = openMatch[1];
        const info = openMatch[2];
        if (marker[0] !== '`' || !info.includes('`')) {
          fenceChar = marker[0];
          fenceLen = marker.length;
          prevWasBlankOrStart = false;
          prevWasList = false;
          return line;
        }
      }

      const rewritten = line.replace(/^( *)•\s+/, '$1- ');
      prevWasList = /^ *(?:[-*+]|\d+[.)])\s+/.test(rewritten);
      prevWasBlankOrStart = false;
      return rewritten;
    })
    .join('\n');
}

function extractText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function useTransientCopied(timeoutMs = 1500): [boolean, () => void] {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const markCopied = () => {
    setCopied(true);
    if (typeof window !== 'undefined') {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, timeoutMs);
    }
  };

  return [copied, markCopied];
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, markCopied] = useTransientCopied();
  let lang = '';
  if (isValidElement<{ className?: string }>(children) && typeof children.props.className === 'string') {
    const m = children.props.className.match(/language-([^\s]+)/);
    if (m) lang = m[1];
  }
  const codeText = extractText(children).replace(/\n$/, '');

  const handleCopy = async () => {
    if (await writeClipboard(codeText)) {
      markCopied();
    }
  };

  return (
    <div className="ai-code-wrap">
      <div className="ai-code-head">
        <span className="ai-code-lang mono">{lang || 'code'}</span>
        <button
          type="button"
          className="ai-code-copy"
          onClick={() => void handleCopy()}
          aria-label="코드 복사"
        >
          {copied ? '복사됨' : '복사'}
        </button>
      </div>
      <pre className="ai-code-block mono">
        <code>{codeText}</code>
      </pre>
    </div>
  );
}

function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const [copied, markCopied] = useTransientCopied();

  if (href && isAllowedExternalUrl(href)) {
    return (
      <a
        className="ai-md-link"
        href={href}
        title={href}
        onClick={(e) => {
          e.preventDefault();
          void openAllowedExternalUrl(href);
        }}
      >
        {children}
      </a>
    );
  }

  if (href && /^https?:\/\//i.test(href)) {
    const handleCopy = async () => {
      if (await writeClipboard(href)) {
        markCopied();
      }
    };
    return (
      <button
        type="button"
        className="ai-md-link ai-md-link-copy"
        title={`${href} (클릭해 주소 복사)`}
        onClick={() => void handleCopy()}
      >
        {children}
        {copied ? <span className="ai-md-copied">복사됨</span> : null}
      </button>
    );
  }

  return <span>{children}</span>;
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => <h1 className="ai-md-h ai-md-h1">{children}</h1>,
  h2: ({ children }) => <h2 className="ai-md-h ai-md-h2">{children}</h2>,
  h3: ({ children }) => <h3 className="ai-md-h ai-md-h3">{children}</h3>,
  h4: ({ children }) => <h4 className="ai-md-h ai-md-h4">{children}</h4>,
  h5: ({ children }) => <h5 className="ai-md-h ai-md-h5">{children}</h5>,
  h6: ({ children }) => <h6 className="ai-md-h ai-md-h6">{children}</h6>,
  p: ({ children }) => <p className="ai-md-p">{children}</p>,
  ul: ({ className, children }) => (
    <ul className={className ? `ai-md-list ${className}` : 'ai-md-list'}>{children}</ul>
  ),
  ol: ({ className, start, children }) => (
    <ol
      start={start}
      className={className ? `ai-md-list ai-md-olist ${className}` : 'ai-md-list ai-md-olist'}
    >
      {children}
    </ol>
  ),
  li: ({ className, children }) => (
    <li className={className ? `ai-md-li ${className}` : 'ai-md-li'}>{children}</li>
  ),
  blockquote: ({ children }) => <blockquote className="ai-md-quote">{children}</blockquote>,
  hr: () => <hr className="ai-md-hr" />,
  del: ({ children }) => <del className="ai-md-del">{children}</del>,
  table: ({ children }) => (
    <div className="ai-md-table-wrap">
      <table className="ai-md-table">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead>{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => <tr>{children}</tr>,
  th: ({ style, children }) => <th style={style}>{children}</th>,
  td: ({ style, children }) => <td style={style}>{children}</td>,
  input: ({ type, checked }) =>
    type === 'checkbox' ? (
      <input type="checkbox" checked={Boolean(checked)} readOnly disabled className="ai-md-task-checkbox" />
    ) : null,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  code: ({ className, children }) => (
    <code className={className ? `ai-inline-code mono ${className}` : 'ai-inline-code mono'}>
      {children}
    </code>
  ),
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  img: ({ alt }) => <span className="ai-md-img-fallback">[이미지: {alt || 'image'}]</span>,
};

/** Full GFM markdown renderer via react-markdown + remark-gfm with zero raw HTML injection. */
export const AiMarkdown = memo(function AiMarkdown({ content }: AiMarkdownProps) {
  const normalized = normalizeMarkdownBullets(content);
  return (
    <div className="ai-markdown">
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
        {normalized}
      </ReactMarkdown>
    </div>
  );
});
