"""Create the local Apple Photos handoff. Sign the definition with macOS shortcuts."""
import calendar
import datetime as dt
import plistlib
import uuid
from pathlib import Path


def build():
    actions = []

    def action(identifier, **params):
        key = str(uuid.uuid4()).upper()
        actions.append(dict(WFWorkflowActionIdentifier='is.workflow.actions.' + identifier,
                            WFWorkflowActionParameters=dict(UUID=key, **params)))
        return key

    def output(key, name):
        return dict(WFSerializationType='WFTextTokenAttachment',
                    Value=dict(Type='ActionOutput', OutputUUID=key, OutputName=name))

    def predicate(prop, op, **params):
        return dict(Property=prop, Operator=op, Unit=4, Removable=True,
                    VariableOverrides=params.pop('overrides', {}), **params)

    action('comment', WFCommentActionText='Find 2026 photos and videos on this iPhone. Choose one month for large libraries. Save the ZIP to On My iPhone, then choose it in Kapchagi. Nothing is uploaded by this shortcut.')
    group = str(uuid.uuid4()).upper()
    periods = ['All of 2026'] + list(calendar.month_name)[1:]
    action('choosefrommenu', GroupingIdentifier=group, WFControlFlowMode=0,
           WFMenuItems=periods, WFMenuPrompt='Choose a range. For large libraries, try one month first.')
    for month, title in enumerate(periods):
        action('choosefrommenu', GroupingIdentifier=group, WFControlFlowMode=1, WFMenuItemTitle=title)
        start = dt.datetime(2026, month or 1, 1)
        end = dt.datetime(2026, month+1, 1) if month and month < 12 else dt.datetime(2027, 1, 1)
        # A plist Date is a UTC instant. Parse wall-clock dates on the phone instead.
        def boundary(value):
            key = action('date', WFDateActionMode='Specified Date',
                         WFDateActionDate=value.isoformat(sep=' '))
            return dict(dateValue=output(key, 'Date'))

        filters = [predicate('Date Taken', 2, overrides=boundary(start-dt.timedelta(seconds=1))),
                   predicate('Date Taken', 0, overrides=boundary(end)),
                   predicate('Is a Screenshot', 4, Bool=False)]
        action('filter.photos', WFContentItemFilter=dict(
            WFSerializationType='WFContentPredicateTableTemplate',
            Value=dict(WFActionParameterFilterPrefix=1, WFContentPredicateBoundedDate=False,
                       WFActionParameterFilterTemplates=filters)),
            WFContentItemSortProperty='Date Taken', WFContentItemSortOrder='Oldest First',
            WFContentItemLimitEnabled=False)
    result = action('choosefrommenu', GroupingIdentifier=group, WFControlFlowMode=2)
    archive = action('makezip', WFInput=output(result, 'Menu Result'),
                     WFZIPName='Kapchagi', WFArchiveFormat='.zip')
    action('documentpicker.save', WFInput=output(archive, 'Archive'),
           WFAskWhereToSave=True, WFSaveFileOverwrite=False)
    return dict(WFWorkflowMinimumClientVersion=900, WFWorkflowMinimumClientVersionString='900',
                WFWorkflowClientVersion='4018.0.4',
                WFWorkflowIcon=dict(WFWorkflowIconGlyphNumber=61699, WFWorkflowIconStartColor=946986751),
                WFWorkflowImportQuestions=[], WFWorkflowInputContentItemClasses=[],
                WFWorkflowOutputContentItemClasses=[], WFWorkflowTypes=[], WFQuickActionSurfaces=[],
                WFWorkflowActions=actions)


if __name__ == '__main__':
    folder = Path('outputs/shortcut')
    folder.mkdir(parents=True, exist_ok=True)
    (folder / 'Kapchagi.shortcut').write_bytes(plistlib.dumps(build(), fmt=plistlib.FMT_BINARY))
