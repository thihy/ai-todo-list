import React from 'react';
import { IconCalendar } from '@ai-todo/app-ui';

/** A marked day distinguishes the selected state at small sizes. */
const TodayGlyph: React.FC<{ planned?: boolean }> = ({ planned = false }) => (
  <IconCalendar size={15} marked={planned} />
);

export default TodayGlyph;
