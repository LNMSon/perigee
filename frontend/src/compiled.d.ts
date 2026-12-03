declare module "virtual:wire-validators" {
  export const isManifest: (
    value: unknown,
  ) => value is import("./types/perigee").Manifest;
  export const hasShape: (
    value: unknown,
  ) => value is import("./types/perigee").BundleFiles;
}
