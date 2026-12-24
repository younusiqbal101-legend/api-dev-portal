/**
 * The Tech Marvaly logo mark (TM between two blue arcs, with a blue and a red wave), redrawn as SVG from the supplied
 * logo so it stays sharp at any size. The letters use `currentColor`, so they follow the text colour (black in light
 * mode, white in dark mode); the arcs and waves keep the brand colours, a lighter step of each on dark backgrounds so the
 * thin waves stay visible (`dark`).
 */
export function BrandMark({ size = 32, title, className, dark }: { size?: number; title?: string; className?: string; dark?: boolean }) {
  const blue = dark ? '#1fa6dc' : '#0a8dc1';
  const red = dark ? '#e5534b' : '#a01e16';
  return (
    <svg className={className} width={size} height={size} style={{ flex: 'none', display: 'block' }} viewBox="2 19 1540 1540"
      role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
      {title && <title>{title}</title>}
      <path fill={blue} d="M12 524C120 300 420 90 745 78C1020 70 1250 200 1403 388C1290 300 1080 160 820 155C560 160 320 300 180 526Z" />
      <path fill={blue} d="M1532 1055C1420 1300 1150 1495 790 1500C480 1500 250 1300 138 1188C320 1335 530 1428 790 1428C1080 1420 1250 1220 1362 1053Z" />
      <path fill="currentColor" d="M265 513H672V641H541V1107H402V641H265Z" />
      <path fill="currentColor" d="M736 1105V575C736 530 770 505 805 505C840 505 865 525 878 550L1003 810L1130 550C1143 525 1170 508 1200 508C1240 508 1272 535 1272 575V1105H1141V835L1070 995C1055 1025 1035 1040 1005 1040C975 1040 955 1025 940 995L868 835V1105Z" />
      <path fill={blue} d="M435 1258C520 1180 640 1160 760 1160C900 1160 1020 1172 1087 1135C1040 1200 990 1218 930 1218C820 1220 700 1214 600 1222C520 1228 470 1240 435 1258Z" />
      <path fill={red} d="M423 1342C510 1265 620 1240 760 1238C900 1238 1010 1252 1077 1215C1030 1280 980 1300 920 1300C810 1300 700 1293 600 1300C510 1306 460 1320 423 1342Z" />
    </svg>
  );
}
