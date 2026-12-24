import { Fragment, forwardRef, type CSSProperties, type ReactNode } from 'react';
import { Button, Descriptions as AntDescriptions, Grid, InputNumber, Space, Tag, Typography, theme, type ButtonProps, type DescriptionsProps, type InputNumberProps } from 'antd';
import { useHref, useLinkClickHandler, type To } from 'react-router-dom';

/**
 * Small building blocks made only of Ant Design components and theme tokens – use these instead of page CSS classes.
 * Spacing: <Flex vertical gap="middle"> / <Space>; text: Typography; colours and sizes: theme tokens.
 */

/** Secondary small text (hints under labels, sub-lines in table cells). `block` puts it on its own line. */
export function Hint({ children, block, style }: { children: ReactNode; block?: boolean; style?: CSSProperties }) {
  const { token } = theme.useToken();
  return (
    <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM, ...(block ? { display: 'block' } : null), ...style }}>
      {children}
    </Typography.Text>
  );
}

/** A preformatted block (JSON, KVM content, logs): Ant Design Typography styles <pre>; scrolls past `maxHeight`. */
export function CodeBlock({ children, maxHeight = 360, height, label }: { children: ReactNode; maxHeight?: number; height?: number; label?: string }) {
  const { token } = theme.useToken();
  return (
    <Typography style={{ marginBottom: 0 }}>
      <pre aria-label={label} style={{ margin: 0, maxHeight: height ?? maxHeight, height, overflow: 'auto', fontSize: token.fontSizeSM, whiteSpace: 'pre' }}>{children}</pre>
    </Typography>
  );
}

/** Ant Design Descriptions that shows one item per row on phones (below `sm`, 576 px), so long values wrap instead of being cut.
 *  Bordered boxes also put each label above its value (vertical layout); plain lists keep "label: value" on one line.
 *  Use it instead of the antd import; `Descriptions.Item` works as before. */
function ResponsiveDescriptions(props: DescriptionsProps) {
  const phone = Grid.useBreakpoint().sm === false;
  return <AntDescriptions {...props} {...(phone ? { column: 1, ...(props.bordered ? { layout: 'vertical' as const } : null) } : null)} />;
}
export const Descriptions = Object.assign(ResponsiveDescriptions, { Item: AntDescriptions.Item });

const METHOD_COLOR: Record<string, string> = { GET: 'green', POST: 'blue', PUT: 'orange', PATCH: 'orange', DELETE: 'red' };
/** An HTTP method as a coloured tag (GET green, POST blue, PUT / PATCH orange, DELETE red). */
export const MethodTag = ({ method }: { method?: string }) => (
  <Tag color={METHOD_COLOR[method?.toUpperCase() ?? ''] ?? 'default'} style={{ minWidth: 58, textAlign: 'center', fontWeight: 600 }}>{method?.toUpperCase()}</Tag>
);

/** A bullet list with Typography spacing (inside alerts, cards and descriptions). */
export function Bullets({ items, compact }: { items: ReactNode[]; compact?: boolean }) {
  return (
    <Typography>
      <ul style={{ margin: 0, ...(compact ? { paddingInlineStart: 18 } : null) }}>
        {items.map((it, i) => <li key={i}>{it}</li>)}
      </ul>
    </Typography>
  );
}

/**
 * A key, reason, code or name (APIM.API_400_MISSING_PARAMETERS, sf-cache-v1) in Ant Design's code style. Long values
 * wrap only after ".", "_" or "-". `size` small for secondary lines, large for page titles; `plain` without the chip.
 */
export function KeyText({ children, size, plain }: { children?: string | null; size?: 'small' | 'large'; plain?: boolean }) {
  const { token } = theme.useToken();
  if (!children) return <Typography.Text type="secondary">–</Typography.Text>;
  const parts = children.split(/(?<=[._-])/);
  const text = parts.map((p, i) => <Fragment key={i}>{p}{i < parts.length - 1 && <wbr />}</Fragment>);
  const fontSize = size === 'small' ? token.fontSizeSM : size === 'large' ? token.fontSizeHeading4 : undefined;
  return plain
    ? <Typography.Text style={{ fontFamily: token.fontFamilyCode, fontSize }}>{text}</Typography.Text>
    : <Typography.Text code strong={size === 'large'} style={{ fontSize }}>{text}</Typography.Text>;
}

/** A Button that opens a portal page: a real link (right-click "Open link in new tab", the address shown on hover),
 *  while a plain click stays in the app – react-router's hook for custom links. */
export const LinkButton = forwardRef<HTMLAnchorElement | HTMLButtonElement, Omit<ButtonProps, 'href' | 'onClick'> & { to: To }>(
  function LinkButton({ to, ...props }, ref) {
    const href = useHref(to);
    const onClick = useLinkClickHandler<HTMLElement>(to);
    return <Button ref={ref} {...props} href={href} onClick={props.disabled ? undefined : onClick} />;
  });

/** A number with its unit after it ("KB", "ms", "s"): Ant Design's Space.Compact + Space.Addon, which replace InputNumber's
 *  deprecated `addonAfter`. Goes straight into a Form.Item (value / onChange / id reach the InputNumber); `style` sizes the pair. */
export function NumberWithUnit({ unit, style, ...props }: Omit<InputNumberProps<number>, 'addonAfter' | 'addonBefore'> & { unit: ReactNode }) {
  return (
    <Space.Compact className={props.disabled ? 'number-with-unit number-with-unit-disabled' : 'number-with-unit'} style={style}>
      <InputNumber<number> {...props} style={{ flex: 1, minWidth: 0 }} />
      <Space.Addon>{unit}</Space.Addon>
    </Space.Compact>
  );
}
