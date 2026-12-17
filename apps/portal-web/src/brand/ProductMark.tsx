/**
 * Outline mark of the portal as a product, shown at the top of the side menu (as the Cloud console shows its product icon
 * above the product's menu). Four interlocking loops, the shape of APIs connecting systems. Our own drawing, in the line
 * style of the console's product icons; it inherits the text colour.
 */
export function ProductMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={`product-mark${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth={1.9} aria-hidden focusable="false">
      <circle cx="8.4" cy="8.4" r="5.2" />
      <circle cx="15.6" cy="8.4" r="5.2" />
      <circle cx="8.4" cy="15.6" r="5.2" />
      <circle cx="15.6" cy="15.6" r="5.2" />
    </svg>
  );
}
