// Run with: node --test supabase/functions/_shared/jpeg.test.ts  (Node 22.18+)
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkJpeg } from './jpeg.ts';

const seg = (marker: number, payload: number[]) => [0xff, marker, ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff, ...payload];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const jpeg = (...segments: number[][]) =>
  new Uint8Array([0xff, 0xd8, ...segments.flat(), 0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9]);

const jfif = seg(0xe0, [...ascii('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const exif = seg(0xe1, [...ascii('Exif\0\0'), ...ascii('MM'), 0, 42, 0, 0, 0, 8]);
const xmp = seg(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>'));
const quant = seg(0xdb, new Array(65).fill(1));

test('accepts a plain JPEG', () => assert.deepEqual(checkJpeg(jpeg(jfif, quant)), { ok: true }));
test('rejects EXIF metadata', () => assert.equal(checkJpeg(jpeg(jfif, exif, quant)).ok, false));
test('rejects XMP metadata', () => assert.equal(checkJpeg(jpeg(jfif, xmp)).ok, false));
test('rejects files that are not JPEG', () => assert.equal(checkJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47])).ok, false));
test('rejects empty files', () => assert.equal(checkJpeg(new Uint8Array()).ok, false));
test('rejects files over the size limit', () => assert.equal(checkJpeg(jpeg(jfif), 10).ok, false));
test('rejects truncated segments', () => assert.equal(checkJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x40, 1])).ok, false));
