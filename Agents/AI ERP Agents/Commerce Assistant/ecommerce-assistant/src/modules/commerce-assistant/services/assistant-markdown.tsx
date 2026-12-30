/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import { ICommerceApiSettings } from '@msdyn365-commerce/core';
import { generateImageUrl } from '@msdyn365-commerce-modules/retail-actions';
import * as React from 'react';

import { assistantStyles } from '../commerce-assistant.styles';

// Delimiter-bounded alternatives never rescan past another possible opener.
// Consume escaped punctuation first so it cannot become a formatting opener.
const INLINE_MARKDOWN_PATTERN = /(\\[!-/:-@[-`{-~])|!\[((?:\\.|[^[\]\\])*)\]\(([^()[\]\s]+)\)|\[((?:\\.|[^[\]\\])+)\]\(([^()[\]\s]+)\)|\*\*((?:\\.|[^*\\])+)\*\*|https:\/\/[^\s<>]+/g;
const decodeEscapedPunctuation = (value: string): string => value.replace(/\\([!-/:-@[-`{-~])/g, '$1');
const PRODUCT_IMAGE_PATH_PATTERN = /^\/?Products\/[A-Za-z0-9 ._/-]+\.(?:png|jpe?g|webp|gif|avif)$/i;

const getProductImageUrl = (imagePath: string, apiSettings: ICommerceApiSettings): string | undefined => {
    let path = imagePath;
    let settings = apiSettings;
    try {
        if (apiSettings.baseImageUrl) {
            const mediaUrl = new URL(apiSettings.baseImageUrl);
            if (/\/imageFileData\/(?:search)?$/.test(mediaUrl.pathname)) {
                mediaUrl.pathname = mediaUrl.pathname.replace(/\/imageFileData\/(?:search)?$/, '/imageFileData/search');
                mediaUrl.search = '?fileName=/';
                mediaUrl.hash = '';
                settings = { ...apiSettings, baseImageUrl: mediaUrl.toString() };
            }
        }
        if (/^https:\/\//i.test(path)) {
            if (!settings.baseImageUrl) {
                return undefined;
            }
            const imageUrl = new URL(path);
            const mediaUrl = new URL(settings.baseImageUrl);
            if (
                imageUrl.origin !== mediaUrl.origin ||
                imageUrl.pathname !== mediaUrl.pathname ||
                imageUrl.username ||
                imageUrl.password ||
                imageUrl.searchParams.getAll('fileName').length !== 1
            ) {
                return undefined;
            }

            path = imageUrl.searchParams.get('fileName') ?? '';
        } else {
            path = decodeURIComponent(path);
        }
    } catch {
        return undefined;
    }

    const normalizedPath = path.replace(/^\//, '');
    if (!PRODUCT_IMAGE_PATH_PATTERN.test(path) || normalizedPath.split('/').some(segment => segment === '.' || segment === '..')) {
        return undefined;
    }

    return generateImageUrl(normalizedPath, settings);
};

const getLinkUrl = (value: string): string | undefined => {
    try {
        const decoded = decodeURIComponent(value);
        if (
            /[\\\s]/.test(value) ||
            decoded.includes('\\') ||
            Array.from(decoded).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
        ) {
            return undefined;
        }

        if (value.startsWith('/') && !decoded.startsWith('//')) {
            return value;
        }

        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
    } catch {
        return undefined;
    }
};

/**
 * Renders safe links, Commerce product images and bold text without interpreting HTML.
 * @param text - Raw assistant reply.
 * @param apiSettings - Current storefront API settings used to resolve Commerce image paths.
 * @returns The reply as React elements.
 */
export const renderAssistantText = (text: string, apiSettings: ICommerceApiSettings): React.ReactNode => {
    return text.split('\n').map((line, lineIndex) => {
        const content: React.ReactNode[] = [];
        let lastIndex = 0;
        let match: RegExpExecArray | null;
        let segmentIndex = 0;

        INLINE_MARKDOWN_PATTERN.lastIndex = 0;
        while ((match = INLINE_MARKDOWN_PATTERN.exec(line)) !== null) {
            if (match.index > lastIndex) {
                content.push(decodeEscapedPunctuation(line.slice(lastIndex, match.index)));
            }

            if (match[1] !== undefined) {
                content.push(decodeEscapedPunctuation(match[1]));
            } else if (match[2] !== undefined) {
                const imageUrl = getProductImageUrl(match[3], apiSettings);
                const label = decodeEscapedPunctuation(match[2]);
                content.push(
                    imageUrl ? (
                        <img key={`${lineIndex}-${segmentIndex}`} src={imageUrl} alt={label} style={assistantStyles.productImage} />
                    ) : (
                        label
                    )
                );
            } else if (match[6] !== undefined) {
                content.push(<strong key={`${lineIndex}-${segmentIndex}`}>{decodeEscapedPunctuation(match[6])}</strong>);
            } else {
                const isMarkdownLink = match[4] !== undefined;
                const rawUrl = isMarkdownLink ? match[5] : match[0].replace(/[.,;:!?)\]]+$/, '');
                const label = isMarkdownLink ? decodeEscapedPunctuation(match[4]) : rawUrl;
                const href = getLinkUrl(rawUrl);
                content.push(
                    href ? (
                        <a
                            key={`${lineIndex}-${segmentIndex}`}
                            href={href}
                            target='_blank'
                            rel='noopener noreferrer'
                            style={{ color: 'inherit', textDecoration: 'underline', overflowWrap: 'anywhere' }}
                        >
                            {label}
                        </a>
                    ) : (
                        label
                    )
                );
                if (!isMarkdownLink) {
                    content.push(match[0].slice(rawUrl.length));
                }
            }

            segmentIndex += 1;
            lastIndex = INLINE_MARKDOWN_PATTERN.lastIndex;
        }

        if (lastIndex < line.length) {
            content.push(decodeEscapedPunctuation(line.slice(lastIndex)));
        }

        return (
            <div key={lineIndex} className='ms-commerce-assistant__line'>
                {line.length > 0 ? content : '\u00a0'}
            </div>
        );
    });
};
