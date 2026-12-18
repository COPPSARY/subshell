import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="88 88 336 336" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M202 88H420L376 176H202A18 18 0 0 0 202 212H265L221 300H202A106 106 0 0 1 202 88Z"
        fill="currentColor"
      />
      <path
        d="M202 88H420L376 176H202A18 18 0 0 0 202 212H265L221 300H202A106 106 0 0 1 202 88Z"
        transform="rotate(180 256 256)"
        fill="currentColor"
      />
    </svg>
  );
}
