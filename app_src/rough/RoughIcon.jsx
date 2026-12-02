// Rough edges (毛边) button icon: a slab serif T with a jagged line on each
// side. Same props as a react-icons icon.
import React from "react";

const LETTER = "M134 64H642Q668 64 668 90V250Q668 276 642 276H610Q588 276 585 250L574 180Q572 159 552 159H453V595Q453 608 468 612L522 623Q547 627 547 652V684Q547 710 521 710H256Q230 710 230 684V652Q230 627 256 623L310 612Q325 608 325 595V159H225Q206 159 204 180L192 250Q189 276 168 276H134Q108 276 108 250V90Q108 64 134 64Z";
const JAGS = "M82 313L132 400L57 455L107 544M703 309L655 395L733 450L681 538";

export default function RoughIcon({ size = 14, className, ...rest }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="20 12 748 748"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...rest}
    >
      <path d={LETTER} />
      <path d={JAGS} fill="none" stroke="currentColor" strokeWidth="56" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
