/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import * as React from 'react';

/**
 * Inline styles keep the assistant usable without a theme pack.
 * Override any of the `ms-commerce-assistant__*` class names from a theme to restyle it.
 */
export const assistantStyles: Record<string, React.CSSProperties> = {
    launcher: {
        position: 'fixed',
        right: '24px',
        bottom: '24px',
        zIndex: 999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '10px 20px',
        border: '1px solid #e6e6e6',
        borderRadius: '50px',
        background: '#ffffff',
        color: '#000000',
        boxShadow: '0 0 4px rgba(102,102,102,.5)',
        cursor: 'pointer',
        textAlign: 'left'
    },
    launcherTitle: {
        display: 'block',
        fontWeight: 'bold',
        fontSize: '120%'
    },
    launcherText: {
        display: 'block'
    },
    panel: {
        position: 'fixed',
        right: '24px',
        bottom: '24px',
        width: '30em',
        maxWidth: 'calc(100vw - 48px)',
        height: '60vh',
        maxHeight: 'calc(100vh - 48px)',
        display: 'flex',
        flexDirection: 'column',
        background: '#ffffff',
        borderLeft: '1px solid #edebe9',
        boxShadow: '-2px 0 12px rgba(0, 0, 0, 0.12)',
        zIndex: 1000,
        color: '#201f1e',
        textAlign: 'left',
        fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif',
        fontSize: '14px',
        lineHeight: 1.4,
        boxSizing: 'border-box'
    },
    panelHeader: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '16px',
        borderBottom: '1px solid #edebe9',
        background: '#358717',
        color: '#ffffff',
        flex: '0 0 auto'
    },
    panelTitle: {
        margin: 0,
        fontSize: '16px',
        fontWeight: 600,
        color: '#ffffff'
    },
    closeButton: {
        border: 'none',
        background: 'transparent',
        fontSize: '18px',
        lineHeight: 1,
        cursor: 'pointer',
        color: '#ffffff',
        padding: '4px 8px'
    },
    transcript: {
        flex: '1 1 auto',
        overflowY: 'auto',
        padding: '16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px'
    },
    messageUser: {
        alignSelf: 'flex-end',
        maxWidth: '80%',
        padding: '10px 14px',
        borderRadius: '14px 14px 2px 14px',
        background: '#ffffff',
        color: '#201f1e',
        border: '1px solid #edebe9',
        whiteSpace: 'pre-wrap',
        textAlign: 'left'
    },
    messageAssistant: {
        alignSelf: 'flex-start',
        maxWidth: '80%',
        padding: '10px 14px',
        borderRadius: '14px 14px 14px 2px',
        background: '#ffffff',
        border: '1px solid #edebe9',
        whiteSpace: 'pre-wrap',
        color: '#201f1e',
        textAlign: 'left'
    },
    productImage: {
        display: 'block',
        width: '220px',
        maxWidth: '100%',
        maxHeight: '180px',
        objectFit: 'contain',
        margin: '8px 0'
    },
    status: {
        alignSelf: 'flex-start',
        fontSize: '13px',
        color: '#605e5c'
    },
    alert: {
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: '8px',
        margin: '0 16px 12px',
        padding: '10px 12px',
        borderRadius: '4px',
        background: '#fde7e9',
        color: '#a80000',
        fontSize: '13px'
    },
    alertCloseButton: {
        flexShrink: 0,
        border: 'none',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        padding: '4px 8px',
        fontSize: '16px',
        lineHeight: 1
    },
    composer: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '8px',
        padding: '12px 16px',
        borderTop: '1px solid #edebe9',
        background: '#ffffff'
    },
    input: {
        flex: '1 1 auto',
        minWidth: 0,
        padding: '10px 12px',
        border: '1px solid #8a8886',
        borderRadius: '18px',
        fontSize: '14px',
        color: '#201f1e',
        background: '#ffffff'
    },
    inputLimit: {
        flex: '1 0 100%',
        fontSize: '12px',
        color: '#605e5c'
    },
    sendButton: {
        padding: '10px 18px',
        border: 'none',
        borderRadius: '18px',
        background: '#358717',
        color: '#ffffff',
        fontWeight: 600,
        cursor: 'pointer'
    }
};
