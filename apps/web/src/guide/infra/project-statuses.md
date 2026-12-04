# Project Statuses

**Infra → Project Statuses** is the list of statuses a project can have. The starting list is **Active**, **On hold**, **Archived**, **Suspended** and **Transferred**.

## The fields
| Field | What it does |
|---|---|
| **Name** | What people see, e.g. "On hold". Can be renamed at any time |
| **Key** | A fixed code for the status, made from the name when left blank. It can't change after the status is created, so renaming never breaks anything |
| **Monitor sites** | **No** = Monitoring stops checking, and alerting for, the sites of every project in this status |
| **Colour** | The badge colour |
| **Order in the list** | Where it appears in the Status dropdown |
| **Default for new projects** | The status a new project starts with. There is always exactly one: to change it, tick it on another status |

## Monitor sites, in practice
In the starting list, **Active** and **On hold** are monitored; **Archived**, **Suspended** and **Transferred** are not. Set a project to a status with **Monitor sites** off and its sites move to **Project not monitored** in Monitoring: no checks, no alerts. Set it back to **Active** and checking starts again. See [Sites that are not checked](guide:monitoring/not-checked).

## Deleting a status
A status that any project uses can't be deleted. The message lists those projects: change their status first, then delete it. The default status, and the last one left, can't be deleted either.

> **Admin:** adding and changing statuses needs Project Statuses **Editor**; deleting needs **Admin**. Project statuses aren't imported or exported with Excel.
