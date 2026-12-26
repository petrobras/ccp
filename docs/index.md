# ccp - Centrifugal Compressor Performance

ccp is a python library for calculation of centrifugal compressor performance.
The code uses 
[CoolProp](http://www.coolprop.org/) / 
[REFPROP](https://www.nist.gov/srd/refprop)
for the gas properties calculations.
It also includes a desktop / web application for performance tests, curves
conversion and performance evaluation, started with `ccp-app` (see
{doc}`getting_started/installation`).

::::{grid} 2
:gutter: 2

:::{grid-item-card} 
:class-body: text-center
:link: getting_started/overview
:link-type: doc
```{image} /_static/img/getting_started.svg
:height: 50
```
### Getting Started 

New to ccp? Check out the getting started guides. They contain an
introduction to ccp main concepts and links to additional tutorials.
:::

:::{grid-item-card} 
:class-body: text-center
:link: user_guide/user_guide
:link-type: doc
```{image} /_static/img/user_guide.svg
:height: 50
```
### User Guide

The user guide provides in-depth information on the
key concepts of ccp with useful background information and explanation.
:::

:::{grid-item-card} 
:class-body: text-center
:link: references/api
:link-type: doc
```{image} /_static/img/api.svg
:height: 50
```
### API Reference

The api reference contains a detailed description of the functions,
modules, and objects included in ccp. The reference describes how the
methods work and which parameters can be used.
:::

:::{grid-item-card} 
:class-body: text-center
:link: contributing
:link-type: doc
```{image} /_static/img/contributor.svg
:height: 50
```
### Contributor's Guide
Saw a typo in the documentation? Want to improve
existing functionalities? The contributing guidelines will guide
you through the process of improving ccp.

:::

:::{grid-item-card}
:columns: 12
:class-body: text-center
:link: user_guide/ptc10_simulator
:link-type: doc
```{image} /_static/img/simulator.svg
:height: 50
```
### ASME PTC 10 Test Bench Simulator

Interactive browser simulator of an ASME PTC 10 Type 2 closed-loop performance test — control speed, throttle valve, gas mixture (`CO₂ / R134a / N₂`), balance-piston diagnostics, thermal soak, and surge search live.
:::

::::


```{toctree}
:maxdepth: 1
:caption: Getting Started
getting_started/overview
getting_started/installation
```

```{toctree}
---
maxdepth: 1
caption: User Guide
---
user_guide/user_guide
```

```{toctree}
---
maxdepth: 1
caption: References
---
references/api
```

```{toctree}
---
maxdepth: 1
caption: Contributing
---
contributing
documentation_guide
```

```{toctree}
---
maxdepth: 1
caption: Release Notes
---
release_notes/release_notes
```
