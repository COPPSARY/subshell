import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 1;
  return (
    <Svg
      accessibilityLabel="SubShell"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="88 88 336 336"
    >
      <ThemedPath
        d="M202 88H420L376 176H202A18 18 0 0 0 202 212H265L221 300H202A106 106 0 0 1 202 88Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
      <ThemedPath
        d="M202 88H420L376 176H202A18 18 0 0 0 202 212H265L221 300H202A106 106 0 0 1 202 88Z"
        transform="rotate(180 256 256)"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
