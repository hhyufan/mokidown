import { expect, it } from 'vitest';
import { clipboardImageSources } from './clipboardImages';

it('reads original image sources from Windows paths, URI lists and copied web images', () => {
  expect(clipboardImageSources({ paths: ['C:\\Images\\my photo.png', 'C:\\file.txt'] }))
    .toEqual(['C:/Images/my photo.png']);
  expect(clipboardImageSources({ uriList: '# comment\r\nfile:///C:/Images/photo.png' }))
    .toEqual(['file:///C:/Images/photo.png']);
  expect(clipboardImageSources({ html: '<img src="https://example.com/image?id=1">' }))
    .toEqual(['https://example.com/image?id=1']);
  expect(clipboardImageSources({ text: './assets/image.png' })).toEqual(['./assets/image.png']);
});

it('does not replace copied prose, Markdown source or mixed HTML with an image', () => {
  expect(clipboardImageSources({ text: 'See https://example.com/photo.png' })).toEqual([]);
  expect(clipboardImageSources({ text: '![photo](https://example.com/photo.png)' })).toEqual([]);
  expect(clipboardImageSources({ html: '<p>Caption<img src="https://example.com/photo.png"></p>' }))
    .toEqual([]);
  expect(clipboardImageSources({ html: '<img src="data:image/png;base64,AAAA">' })).toEqual([]);
});
