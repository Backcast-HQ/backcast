// The one function the map build uses, typed loosely: its output is checked where it's read.
declare module "topojson-client" {
  export function feature(topology: unknown, object: unknown): unknown;
}
