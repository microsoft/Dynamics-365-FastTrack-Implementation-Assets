/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import { shallow } from 'enzyme';
import * as React from 'react';

import { ICommerceAssistantViewProps } from '../commerce-assistant';
import { CommerceAssistantView } from '../commerce-assistant.view';

describe('commerce assistant view extension', () => {
    it('receives panel styles through view props without importing implementation helpers', () => {
        const panelStyle: React.CSSProperties = { position: 'fixed', width: '420px' };
        const panelHeaderStyle: React.CSSProperties = { display: 'flex', padding: '16px' };
        const props = {
            moduleProps: {},
            isOpen: true,
            resources: { panelTitle: 'Shopping assistant' },
            panelStyle,
            panelHeaderStyle
        } as ICommerceAssistantViewProps;

        const wrapper = shallow(<CommerceAssistantView {...props} />);

        expect(wrapper.find('.ms-commerce-assistant__panel').prop('style')).toBe(panelStyle);
        expect(wrapper.find('.ms-commerce-assistant__panel-header').prop('style')).toBe(panelHeaderStyle);
    });
});
