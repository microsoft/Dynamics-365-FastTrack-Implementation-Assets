/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import { Module } from '@msdyn365-commerce-modules/utilities';
import * as React from 'react';

import { ICommerceAssistantViewProps } from './commerce-assistant';

/**
 * CommerceAssistantView component.
 * @extends {React.PureComponent<ICommerceAssistantViewProps>}
 */
export const CommerceAssistantView: React.FC<ICommerceAssistantViewProps> = props => {
    const {
        moduleProps,
        isOpen,
        heading,
        panelStyle,
        panelHeaderStyle,
        launcher,
        panelTitle,
        closeButton,
        transcript,
        composer,
        alert
    } = props;

    return (
        <Module {...moduleProps}>
            {heading}
            {launcher}
            {isOpen ? (
                <div
                    className='ms-commerce-assistant__panel'
                    style={panelStyle}
                    role='dialog'
                    aria-modal='false'
                    aria-label={props.resources.panelTitle}
                >
                    <div className='ms-commerce-assistant__panel-header' style={panelHeaderStyle}>
                        {panelTitle}
                        {closeButton}
                    </div>
                    {transcript}
                    {alert}
                    {composer}
                </div>
            ) : null}
        </Module>
    );
};

export default CommerceAssistantView;
