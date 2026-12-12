import Svg, { Rect } from "react-native-svg";

// The Pastille at 32 px grid (apps/web/src/assets/yunoo-mark-small.svg), sharp at icon sizes.
export function YunooWordmark(props: { readonly height: number }) {
  return (
    <Svg accessibilityLabel="yunoo" height={props.height} width={props.height} viewBox="0 0 32 32">
      <Rect width={32} height={32} rx={7.2} fill="#5b7cf6" />
      <Rect x={8} y={9} width={5} height={12} rx={2.5} fill="#121318" />
      <Rect x={19} y={9} width={5} height={12} rx={2.5} fill="#121318" />
      <Rect x={9} y={11} width={2} height={2} fill="#fff" />
      <Rect x={20} y={11} width={2} height={2} fill="#fff" />
      <Rect x={3} y={22} width={4} height={2} fill="#ff8fb1" />
      <Rect x={25} y={22} width={4} height={2} fill="#ff8fb1" />
    </Svg>
  );
}
