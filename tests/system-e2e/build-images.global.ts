import { buildImages } from '@competitor-pulse/test-support';

/** Builds the images once before the test files that use them run in parallel. */
export default function setup(): void {
  buildImages();
}
