/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import { ICommerceApiSettings } from '@msdyn365-commerce/core';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { renderAssistantText } from '../services/assistant-markdown';

const apiSettings = {
    baseImageUrl: 'https://images.example.test/cms/image?fileName=/'
} as ICommerceApiSettings;

describe('commerce assistant markdown rendering', () => {
    it('decodes escaped punctuation in plain names and formatted labels without enabling escaped formatting', () => {
        const markup = renderToStaticMarkup(
            <>
                {renderAssistantText(
                    'Wholesale\\_2026 **Wholesale\\_2026** [Wholesale\\_2026](/catalog) \\*\\*literal\\*\\* \\[literal\\](/catalog)',
                    apiSettings
                )}
            </>
        );
        expect(markup).not.toContain('\\');
        expect(markup).toContain('Wholesale_2026 <strong>Wholesale_2026</strong>');
        expect(markup).toContain('>Wholesale_2026</a>');
        expect(markup).toContain('**literal** [literal](/catalog)');
        expect(markup).not.toContain('<strong>literal</strong>');
    });

    it.each(['['.repeat(32768), '[name](missing'.repeat(2500).slice(0, 32768)])(
        'renders a bounded malformed line without quadratic delimiter rescanning',
        text => {
            const start = Date.now();
            const markup = renderToStaticMarkup(<>{renderAssistantText(text, apiSettings)}</>);
            expect(markup).toContain(text);
            expect(Date.now() - start).toBeLessThan(500);
        }
    );
    it('renders Commerce product image markdown using the storefront media URL', () => {
        const markup = renderToStaticMarkup(
            <>{renderAssistantText("1. ![Fastik Kid's Shirt](Products/63301_000_001.png)", apiSettings)}</>
        );

        expect(markup).toContain('<img');
        expect(markup).toContain('alt="Fastik Kid&#x27;s Shirt"');
        expect(markup).toContain('63301_000_001.png');
        expect(markup).not.toContain('![Fastik');
    });

    it('does not load images from arbitrary or traversal paths', () => {
        const markup = renderToStaticMarkup(
            <>{renderAssistantText('![External](https://attacker.example/pixel.png) ![Traversal](Products/../private.png)', apiSettings)}</>
        );

        expect(markup).not.toContain('<img');
        expect(markup).not.toContain('attacker.example');
        expect(markup).not.toContain('private.png');
        expect(markup).toContain('External');
        expect(markup).toContain('Traversal');
    });

    it('renders bare HTTPS and Markdown links without swallowing following punctuation', () => {
        const markup = renderToStaticMarkup(
            <>
                {renderAssistantText(
                    'Pay: https://payments.example.test/checkout?id=123. [Product](/awbusiness/coat.p) **Available**',
                    apiSettings
                )}
            </>
        );
        expect(markup).toContain('href="https://payments.example.test/checkout?id=123"');
        expect(markup).toContain('href="/awbusiness/coat.p"');
        expect(markup).toContain('target="_blank" rel="noopener noreferrer"');
        expect(markup).toContain('</a>. ');
        expect(markup).toContain('<strong>Available</strong>');
    });

    it.each([
        'javascript:alert%281%29',
        'data:text/html,test',
        '//attacker.example/path',
        '/%2fattacker.example/path',
        '/%5cattacker.example/path',
        'https://user:password@attacker.example/path',
        'https://example.test/%0apath'
    ])('does not create unsafe links for %s', url => {
        const markup = renderToStaticMarkup(<>{renderAssistantText(`[Label](${url})`, apiSettings)}</>);
        expect(markup).not.toContain('<a');
        expect(markup).toContain('Label');
    });

    it.each(['https://payments.example.test/checkout?note=delivery%20details', '/checkout/delivery%20details'])(
        'preserves safely encoded spaces in checkout link %s',
        url => {
            const markup = renderToStaticMarkup(<>{renderAssistantText(`[Checkout](${url})`, apiSettings)}</>);
            expect(markup).toContain(`href="${url}"`);
        }
    );

    it('renders an encoded Commerce image beneath its product text', () => {
        const markup = renderToStaticMarkup(
            <>{renderAssistantText("Men's coat - $170\n![Coat](Products/Mens%20Coat.png)", apiSettings)}</>
        );
        expect(markup).toContain('<img');
        expect(markup).toContain('alt="Coat"');
        expect(markup.indexOf('<img')).toBeGreaterThan(markup.indexOf('$170</div>'));
    });

    it('resolves product image URLs from the configured Commerce media endpoint', () => {
        const markup = renderToStaticMarkup(
            <>
                {renderAssistantText(
                    '![Coat](https://images.example.test/cms/image?fileName=%2FProducts%2Fcoat.png&width=200)',
                    apiSettings
                )}
            </>
        );
        expect(markup).toContain('<img');
        expect(markup).toContain('coat.png');
        expect(markup).not.toContain('width=200');
    });

    it.each(['', 'search', 'search?fileName=/'])('normalizes the CMS media base %s and permits AVIF', suffix => {
        const base = 'https://images-test.cms.commerce.dynamics.com/cms/api/site/imageFileData/';
        const settings = { baseImageUrl: `${base}${suffix}` } as ICommerceApiSettings;
        const markup = renderToStaticMarkup(
            <>{renderAssistantText(`![Coat](${base}search?fileName=%2FProducts%2Fcoat.avif&width=200)`, settings)}</>
        );
        expect(markup).toContain('<img');
        expect(markup).toContain('imageFileData/search?fileName=');
        expect(markup).toContain('coat.avif');
        expect(markup).not.toContain('width=200');
        expect(markup).not.toContain('searchProducts');
    });

    it.each([
        'Products/%2e%2e/private.png',
        '//Products/coat.png',
        'https://images.example.test/other?fileName=Products/coat.png',
        'https://images.example.test/cms/image?fileName=Products/../private.png',
        'https://images.example.test/cms/image?fileName=https://attacker.example/pixel.png',
        'https://images.example.test/cms/image?fileName=Products/coat.png&fileName=Products/other.png',
        'https://user:password@images.example.test/cms/image?fileName=Products/coat.png'
    ])('rejects unsafe image path %s', path => {
        const markup = renderToStaticMarkup(<>{renderAssistantText(`![Coat](${path})`, apiSettings)}</>);
        expect(markup).not.toContain('<img');
        expect(markup).not.toContain('<a');
    });
});
